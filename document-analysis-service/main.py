import logging
import os
import cv2
import numpy as np
import subprocess
import tempfile
from fastapi import FastAPI, UploadFile, File, Form, Depends, HTTPException
from fastapi.responses import Response, JSONResponse
from defusedxml import ElementTree
import cairosvg
from cairosvg.parser import Tree
from pillow_heif import register_heif_opener

import limits
from analyze_ops import analyze_image, analyze_pdf
from auth import verify_internal_key
from cut_out import router as cut_out_router
from file_times import router as file_times_router
from fingerprint import router as fingerprint_router
from limits import check_dimensions, open_image, read_upload
from media import router as media_router
from office import router as office_router
from page_parts import read_part
# X2 DLP submodules
from render import router as render_router
from signatures import router as signatures_router
from watermark_ops import router as watermark_router

register_heif_opener()

# JSON is read as before when a caller leaves out its content type; newer FastAPI refuses that by default.
app = FastAPI(title="Document Analysis Service", strict_content_type=False)
# Mount X2 routers
app.include_router(cut_out_router)
app.include_router(media_router)
app.include_router(file_times_router)
app.include_router(fingerprint_router)
app.include_router(office_router)
app.include_router(render_router)
app.include_router(signatures_router)
app.include_router(watermark_router)

if not os.environ.get("INTERNAL_SERVICE_KEY"):
    # No built-in fallback: a guessable key would open the service to anyone on the network.
    raise RuntimeError("INTERNAL_SERVICE_KEY environment variable is required")

logger = logging.getLogger(__name__)

@app.get("/healthz")
def healthz():
    return {"status": "ok"}

@app.post("/analyze")
def analyze(file: UploadFile = File(...), password: str = Form(None), first_page: int = Form(None), last_page: int = Form(None),
            picture_page: int = Form(1), key: str = Depends(verify_internal_key)):
    contents = read_upload(file)
    if (file.filename or "").lower().endswith(".pdf") or file.content_type == "application/pdf":
        if first_page is not None:
            return JSONResponse(read_part(contents, password, first_page, first_page if last_page is None else last_page))
        return JSONResponse(analyze_pdf(contents, password))
    return JSONResponse(analyze_image(contents, picture_page))

@app.post("/enhance-image")
def enhance_image(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = read_upload(file)
    open_image(contents)
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    
    if img is None:
        raise HTTPException(400, "Invalid image")
        
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    
    coords = np.column_stack(np.where(gray > 0))
    if len(coords) > 0:
        angle = cv2.minAreaRect(coords)[-1]
        if angle < -45: angle = -(90 + angle)
        else: angle = -angle
        
        if abs(angle) > 0.5 and abs(angle) < 45:
            (h, w) = gray.shape[:2]
            M = cv2.getRotationMatrix2D((w // 2, h // 2), angle, 1.0)
            gray = cv2.warpAffine(gray, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            
    binary = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 11, 2)
    binary = cv2.fastNlMeansDenoising(binary, h=10)
    
    success, encoded = cv2.imencode(".png", binary)
    return Response(content=encoded.tobytes(), media_type="image/png", headers={"X-Enhancement-Tool": "cv2-classical", "X-Enhancement-Version": "1.0"})

@app.post("/convert")
def convert_document(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        source = os.path.join(folder, "input" + os.path.splitext(file.filename or "")[1])
        out_dir = os.path.join(folder, "out")
        os.mkdir(out_dir)
        with open(source, "wb") as out:
            out.write(contents)
        try:
            subprocess.run([
                "libreoffice", "--headless", "--convert-to", "pdf",
                source, "--outdir", out_dir
            ], check=True, timeout=limits.CONVERT_TIMEOUT_SECONDS, capture_output=True)
            pdf_file = [f for f in os.listdir(out_dir) if f.endswith(".pdf")][0]
            with open(os.path.join(out_dir, pdf_file), "rb") as pdf:
                return Response(content=pdf.read(), media_type="application/pdf")
        except FileNotFoundError:
            raise HTTPException(503, "Conversion is not configured: LibreOffice is not installed")
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "Conversion took too long")
        except Exception as error:
            logger.error("Conversion failed: %s", type(error).__name__)
            raise HTTPException(500, "Conversion failed")

def check_svg_size(svg: bytes) -> None:
    """Reads the drawing's size as the rasteriser will, style sheets included."""
    # Pixels per unit at 96 DPI; a bare number is already pixels.
    units = {"": 1, "px": 1, "pt": 96 / 72, "pc": 16, "in": 96, "cm": 96 / 2.54, "mm": 96 / 25.4, "em": 16, "ex": 8}
    root = Tree(bytestring=svg)
    size = []
    for name, parent in (("width", 300), ("height", 150)):
        value = str(root.get(name, "100%")).strip()
        number = value.rstrip("%abcdefghijklmnopqrstuvwxyz")
        unit = value[len(number):]
        size.append(float(number) * parent / 100 if unit == "%" else float(number) * units[unit])
    check_dimensions(*size)

@app.post("/rasterize-svg")
def rasterize_svg(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = read_upload(file)
    try:
        tree = ElementTree.fromstring(contents)
        for elem in tree.iter():
            if 'script' in elem.tag.lower() or 'foreignobject' in elem.tag.lower():
                elem.clear()
        sanitized = ElementTree.tostring(tree)
        check_svg_size(sanitized)
        # An SVG may declare no size; fall back to the 300x150 a browser would use.
        png_data = cairosvg.svg2png(bytestring=sanitized, parent_width=300, parent_height=150)
        return Response(content=png_data, media_type="image/png")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "Invalid or hostile SVG")

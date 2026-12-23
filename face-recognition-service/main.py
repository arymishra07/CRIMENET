from fastapi import FastAPI, UploadFile, File, HTTPException, Depends, Header, status
import cv2
import numpy as np
import os
import hmac
import logging
import math
from typing import List, Dict, Any, Optional

from engines import get_engine

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


FACE_MODEL_LICENSE_ACK = os.environ.get("FACE_MODEL_LICENSE_ACK", "").lower()
# The InsightFace models are for non-commercial research only; the default OpenCV engine is not restricted.
if os.environ.get("FACE_MATCH_ENGINE", "opencv_sface").lower() == "insightface" and FACE_MODEL_LICENSE_ACK != "true":
    raise RuntimeError(
        "FACE_MODEL_LICENSE_ACK=true is required. "
        "The insightface buffalo_l model used by this engine is for NON-COMMERCIAL RESEARCH PURPOSES ONLY. "
        "You must acknowledge this license restriction by setting FACE_MODEL_LICENSE_ACK=true to start this service."
    )

if not os.environ.get("INTERNAL_SERVICE_KEY"):
    raise RuntimeError("INTERNAL_SERVICE_KEY environment variable is required")

app = FastAPI()

# Engine init
app.state.engine = get_engine()
logger.info(f"Loaded Face Engine: {app.state.engine.name} v{app.state.engine.version} (dim={app.state.engine.dim})")

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_IMAGE_DIM = 8000

MIN_DET_SCORE = float(os.environ.get("MIN_FACE_DET_SCORE", "0.5"))

FACE_RESTORE = os.environ.get("FACE_RESTORE", "off").lower()
if FACE_RESTORE == "advisory":
    try:
        from gfpgan import GFPGANer
        app.state.restorer = GFPGANer(
            model_path='https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth',
            upscale=2,
            arch='clean',
            channel_multiplier=2,
            bg_upsampler=None
        )
        logger.info("GFPGAN restoration model loaded successfully in advisory mode.")
    except Exception as e:
        logger.warning(f"GFPGAN load failed: {e}")
        app.state.restorer = None
else:
    app.state.restorer = None

def service_keys() -> list:
    """The present key and, while it is being changed, the one before."""
    keys = (os.environ.get("INTERNAL_SERVICE_KEY"), os.environ.get("INTERNAL_SERVICE_KEY_PREVIOUS"))
    return [key.encode() for key in keys if key]


def is_service_key(sent: Optional[str]) -> bool:
    # The list is built first: every key is compared, so the time does not tell which one was right.
    return sent is not None and any([hmac.compare_digest(sent.encode(), key) for key in service_keys()])

async def verify_internal_key(x_internal_service_key: Optional[str] = Header(None)):
    if not is_service_key(x_internal_service_key):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid internal service key")
    return x_internal_service_key

def cosine_similarity(v1: List[float], v2: List[float]) -> float:
    v1_arr = np.array(v1)
    v2_arr = np.array(v2)
    return float(np.dot(v1_arr, v2_arr) / (np.linalg.norm(v1_arr) * np.linalg.norm(v2_arr)))

@app.post("/detect-and-embed")
def detect_and_embed(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    if not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Invalid file type.")
        
    contents = file.file.read()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image too large.")
        
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image.")
        
    h, w = img.shape[:2]
    if h > MAX_IMAGE_DIM or w > MAX_IMAGE_DIM:
        raise HTTPException(status_code=413, detail="Image dimensions exceed maximum allowed.")

    detected_faces = app.state.engine.detect_and_embed(img)
    
    results = []
    for face in detected_faces:
        if face["det_score"] < MIN_DET_SCORE:
            continue
            
        restored_flag = False
        original_embedding = face["embedding"]
        
        if app.state.restorer is not None and face["quality_score"] < 0.6:
            bbox = face["bbox"]
            x1, y1, x2, y2 = [int(v) for v in bbox]
            pad_x = int((x2 - x1) * 0.2)
            pad_y = int((y2 - y1) * 0.2)
            
            cx1 = max(0, x1 - pad_x)
            cy1 = max(0, y1 - pad_y)
            cx2 = min(w, x2 + pad_x)
            cy2 = min(h, y2 + pad_y)
            
            crop = img[cy1:cy2, cx1:cx2]
            if crop.size > 0:
                try:
                    _, _, restored_crop = app.state.restorer.enhance(crop, has_aligned=False, only_center_face=True, paste_back=True)
                    if restored_crop is not None:
                        # Test if the restored crop gives a better or identical embedding
                        restored_faces = app.state.engine.detect_and_embed(restored_crop)
                        if restored_faces:
                            best_restored = max(restored_faces, key=lambda f: f["det_score"])
                            
                            # Identity consistency check (tauId = 0.8)
                            sim = cosine_similarity(original_embedding, best_restored["embedding"])
                            if sim >= 0.8 and best_restored["det_score"] > face["det_score"]:
                                original_embedding = best_restored["embedding"]
                                restored_flag = True
                except Exception as e:
                    logger.error(f"Restoration failed: {e}")

        results.append({
            "bbox": face["bbox"],
            "det_score": face["det_score"],
            "embedding": original_embedding,
            "keypoints": face["keypoints"],
            "pose": face["pose"],
            "quality_score": face["quality_score"],
            "quality": face["quality"],
            "restored": restored_flag
        })

    return {
        "engine": app.state.engine.name,
        "modelVersion": app.state.engine.version,
        "dim": app.state.engine.dim,
        "faces": results
    }

@app.get("/healthz")
def healthz():
    return {"status": "ok"}

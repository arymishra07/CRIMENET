"""Makes what the measurement of the second reader needs from the document service: worse scans of the invented police
reports, and the cut-outs of their unclear fields. Runs in the service's image, without a network. See measure.ts.

    python prepare.py <folder> font     the Hindi font for scripts/benchmark/draw.ts, and one more invented report
    python prepare.py <folder> scans    <folder>/scans.json  -> inputs/*.pdf
    python prepare.py <folder> cuts     <folder>/places.json -> cuts/*.png
"""
import io
import json
import os
import shutil
import sys

sys.path.insert(0, "/app")
os.environ["INTERNAL_SERVICE_KEY"] = "measurement-only"  # the service does not load without one; nothing is served here

import numpy as np
from PIL import Image, ImageFilter, ImageFont

import cut_out
import render
from made_fir import made_fir

folder, step = sys.argv[1:3]


def read(path: str) -> bytes:
    with open(f"{folder}/{path}", "rb") as file:
        return file.read()


def scan(pdf: bytes, dpi: int, blur: float, noise: float, turned: float) -> bytes:
    """All pages as pictures only. The same input gives the same bytes in the picture every time."""
    dice = np.random.default_rng(20)
    pages = []
    for number in (1, 2):
        try:
            sheet = render._rasterize_page(pdf, "application/pdf", number, dpi).convert("L")
        except Exception:
            break
        sheet = sheet.rotate(turned, fillcolor=255, resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(blur))
        dots = np.asarray(sheet, dtype=np.float32) + dice.normal(0, noise, (sheet.height, sheet.width))
        pages.append(Image.fromarray(np.clip(dots, 0, 255).astype(np.uint8)))
    out = io.BytesIO()
    pages[0].save(out, format="PDF", resolution=dpi, save_all=True, append_images=pages[1:])
    return out.getvalue()


if step == "font":
    os.makedirs(f"{folder}/inputs", exist_ok=True)
    shutil.copy(ImageFont.truetype("NotoSansDevanagari-Regular.ttf", 10).path, f"{folder}/hindi.ttf")
    with open(f"{folder}/inputs/text-fir.pdf", "wb") as out:
        out.write(made_fir())
elif step == "scans":
    for job in json.loads(read("scans.json")):
        with open(f"{folder}/inputs/{job['file']}", "wb") as out:
            out.write(scan(read(f"inputs/{job['of']}.pdf"), **job["how"]))
else:
    os.makedirs(f"{folder}/cuts", exist_ok=True)
    pages: dict = {}
    for place in json.loads(read("places.json")):
        at = (place["file"], place["page"])
        if at not in pages:
            pages[at] = render._rasterize_page(read(f"inputs/{place['file']}"), "application/pdf", place["page"], cut_out.CUT_DPI)
        try:
            cut_out.cut(pages[at], place["rect"], cut_out.CUT_DPI / 72).save(f"{folder}/cuts/{place['cut']}.png")
        except cut_out.HTTPException as refused:
            print(f"not cut out: {place['cut']}, {refused.detail}")

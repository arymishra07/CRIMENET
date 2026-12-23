import io
import os

# The service reads the key when it is imported.
os.environ.setdefault("INTERNAL_SERVICE_KEY", "test-key")

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont


@pytest.fixture
def client():
    from main import app

    return TestClient(app)


@pytest.fixture
def headers():
    return {"x-internal-service-key": os.environ["INTERNAL_SERVICE_KEY"]}


def encoded(image: Image.Image, format: str = "PNG", **options) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format=format, **options)
    return buf.getvalue()


def page_of_text(lines, font, size=(1400, 400)) -> Image.Image:
    image = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(image)
    for row, line in enumerate(lines):
        draw.text((60, 40 + row * 80), line, font=font, fill="black")
    return image


def plain_font(size=36):
    return ImageFont.load_default(size)

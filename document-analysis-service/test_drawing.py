"""Several files are read at once: each request has a thread of its own, and PDFium is not safe in two."""
import subprocess
import sys

# In a process of its own, because the failure ends the whole process and not only one request.
DRAW_AT_ONCE = """
import io
from concurrent.futures import ThreadPoolExecutor

import pdfplumber

from analyze_ops import _picture
from render import _rasterize_page
from test_pages import make_pdf

data = make_pdf([([f"Line {number} of an invented page"] * 20, 0) for number in range(3)])


def read(number):
    if number % 2:
        return _rasterize_page(data, "application/pdf", 1 + number % 3, 100).width
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return [_picture(page).width for page in pdf.pages]


with ThreadPoolExecutor(8) as pool:
    print(len(list(pool.map(read, range(80)))))
"""


def test_files_drawn_at_the_same_time_do_not_bring_the_service_down():
    done = subprocess.run([sys.executable, "-c", DRAW_AT_ONCE], capture_output=True, text=True, timeout=120)
    assert (done.returncode, done.stdout.strip()) == (0, "80"), done.stderr[-500:]

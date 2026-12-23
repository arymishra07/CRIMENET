"""The one place where a PDF page becomes a picture."""
from threading import Lock

import limits

# PDFium keeps state for the whole process. Two requests drawing at once corrupt it, and the service dies.
_one_at_a_time = Lock()


def draw_page(page, dpi: int):
    """Only this step uses PDFium. Text and tables are read by another library, and that one can run at once."""
    limits.check_dimensions(page.width * dpi / 72, page.height * dpi / 72)
    with _one_at_a_time:
        return page.to_image(resolution=dpi).original

"""
Letters that stand at a slant: a stamp or a watermark over the page ("DUPLICATE", the name of a bank). In reading order
they fall in between the letters of the lines they cross, so that a sum of 5,267.64 became "5T,267.64". They are taken
apart from the lines and given after them.
"""
# About six degrees. A page that was scanned a little askew keeps its letters.
LEAST_SLANT = 0.1


def _is_slanted(char: dict) -> bool:
    a, b = (abs(part) for part in char.get("matrix", (1, 0))[:2])
    return min(a, b) > LEAST_SLANT * max(a, b)


def lines_of(chars: list) -> list:
    """The slanted letters as lines, in the order in which the file draws them."""
    lines, last = [], None
    for char in chars:
        middle = ((char["x0"] + char["x1"]) / 2, (char["top"] + char["bottom"]) / 2)
        near = last is not None and max(abs(middle[0] - last[0]), abs(middle[1] - last[1])) < 2 * char["size"]
        if near:
            lines[-1] += char["text"]
        else:
            lines.append(char["text"])
        last = middle
    # The same words are often drawn many times over one page.
    return list(dict.fromkeys(line for line in (" ".join(line.split()) for line in lines) if line))


def without_slanted(page) -> tuple:
    """(the page without its slanted letters, those letters). Most pages have none and stay as they are."""
    slanted = [char for char in page.chars if _is_slanted(char)]
    if not slanted:
        return page, []
    return page.filter(lambda part: part.get("object_type") != "char" or not _is_slanted(part)), slanted

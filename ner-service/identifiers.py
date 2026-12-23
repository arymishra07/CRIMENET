"""
Government identifiers. Aadhaar numbers never leave this service in clear: callers get the
last four digits, plus a keyed digest to tell whether two mentions are the same number.
"""
import hashlib
import hmac
import os
import re

# Verhoeff algorithm tables
VERHOEFF_D = [
    [0,1,2,3,4,5,6,7,8,9], [1,2,3,4,0,6,7,8,9,5], [2,3,4,0,1,7,8,9,5,6],
    [3,4,0,1,2,8,9,5,6,7], [4,0,1,2,3,9,5,6,7,8], [5,9,8,7,6,0,4,3,2,1],
    [6,5,9,8,7,1,0,4,3,2], [7,6,5,9,8,2,1,0,4,3], [8,7,6,5,9,3,2,1,0,4],
    [9,8,7,6,5,4,3,2,1,0]
]
VERHOEFF_P = [
    [0,1,2,3,4,5,6,7,8,9], [1,5,7,6,2,8,3,0,9,4], [5,8,0,3,7,9,6,1,4,2],
    [8,9,1,6,0,4,3,5,2,7], [9,4,5,3,1,2,6,8,7,0], [4,2,8,6,5,7,3,9,0,1],
    [2,7,9,3,8,0,6,4,1,5], [7,0,4,6,9,1,3,2,5,8]
]

# Looks ahead, so a group of digits in front of a number cannot hide it. A number written
# after "+" is a telephone number, not an Aadhaar.
AADHAAR_CANDIDATE = re.compile(r'(?<![+\d])(?=(\d{4}[-\s]?\d{4}[-\s]?\d{4})(?!\d))')

# Separates this use of the service secret from its use as the request key.
MATCH_KEY_LABEL = b"crimenet/ner/aadhaar-match/v1"


def validate_verhoeff(num_str: str) -> bool:
    c = 0
    for i, item in enumerate(reversed(num_str)):
        c = VERHOEFF_D[c][VERHOEFF_P[i % 8][int(item)]]
    return c == 0


def ascii_digits(value: str) -> str:
    """The digits of a value, with Devanagari and Gujarati digits written as 0-9."""
    return "".join(str(int(char)) for char in value if char.isdecimal())


def _match_key() -> bytes:
    # A key of its own once the service key has been changed: a new one would no longer match numbers read before.
    secret = os.environ.get("AADHAAR_MATCH_KEY") or os.environ.get("INTERNAL_SERVICE_KEY")
    if not secret:
        raise RuntimeError("INTERNAL_SERVICE_KEY environment variable is required")
    return hmac.new(secret.encode(), MATCH_KEY_LABEL, hashlib.sha256).digest()


def display_aadhaar(value: str) -> str:
    return f"XXXX-XXXX-{ascii_digits(value)[-4:]}"


def mask_aadhaar(value: str) -> str:
    """The masked number followed by its keyed digest, for matching."""
    digest = hmac.new(_match_key(), ascii_digits(value).encode(), hashlib.sha256).hexdigest()
    return f"{display_aadhaar(value)}-{digest[:32]}"


def find_aadhaar(text: str):
    """(start, end) of every number in the text that passes the Aadhaar checksum."""
    spans, last_end = [], 0
    for match in AADHAAR_CANDIDATE.finditer(text):
        start, end = match.span(1)
        if start >= last_end and validate_verhoeff(ascii_digits(match.group(1))):
            spans.append((start, end))
            last_end = end
    return spans


def redact(text: str) -> str:
    """The text with every Aadhaar number in it masked."""
    for start, end in reversed(find_aadhaar(text)):
        text = text[:start] + display_aadhaar(text[start:end]) + text[end:]
    return text


def redact_entities(entities):
    """Masks Aadhaar numbers that sit inside another finding, such as a UPI address."""
    for entity in entities:
        # The Aadhaar findings are already masked, and their digest must stay as it is.
        if entity["label"] != "aadhaar" or entity["source"] != "rule":
            entity["text"] = redact(entity["text"])
            entity["normalized"] = redact(entity["normalized"])
    return entities

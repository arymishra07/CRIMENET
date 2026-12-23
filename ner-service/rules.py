import re
import dateparser
from typing import Dict, Any

from identifiers import (
    ascii_digits, display_aadhaar, find_aadhaar, mask_aadhaar, redact, redact_entities, validate_verhoeff,
)
from relations import action_relations, kinship
from hindi_names import hindi_kinship

def validate_luhn(num_str: str) -> bool:
    digits = [int(d) for d in num_str]
    checksum = 0
    is_second = False
    for i in range(len(digits) - 1, -1, -1):
        d = digits[i]
        if is_second:
            d = d * 2
            if d > 9:
                d -= 9
        checksum += d
        is_second = not is_second
    return checksum % 10 == 0

def normalize_mobile(mobile: str) -> str:
    cleaned = ascii_digits(mobile)
    if mobile.startswith('+') and not cleaned.startswith('91'):
        return f"+{cleaned}"
    if cleaned.startswith('0091'):
        cleaned = cleaned[2:]
    if len(cleaned) == 11 and cleaned.startswith('0'):
        cleaned = cleaned[1:]
    if len(cleaned) == 13 and cleaned.startswith('910'):
        cleaned = '91' + cleaned[3:]
    if len(cleaned) == 10:
        return f"+91{cleaned}"
    if len(cleaned) == 12 and cleaned.startswith('91'):
        return f"+{cleaned}"
    if len(cleaned) > 10:
        return f"+{cleaned}"
    return mobile

# State and union territory codes on number plates, including ones replaced but still on the road.
INDIAN_STATES = r'(?:AP|AR|AS|BR|CG|GA|GJ|HR|HP|JH|KA|KL|MP|MH|MN|ML|MZ|NL|OD|OR|PB|RJ|SK|TN|TS|TG|TR|UP|UK|UA|WB|AN|CH|DN|DD|DL|JK|LA|LD|PY)'
# The letters after the office number. Delhi writes the first of them against the number: DL-3C-AB-1234.
SERIES = r'(?:[A-Z][-\s]?[A-Z]{1,2}|[A-Z]{1,3})'
MISREAD_PLATE = rf'\b({INDIAN_STATES})[-\s]?([\dOI]{{1,2}})[-\s]?({SERIES})[-\s]?([\dOI]{{4}})\b'

# "AS 12 JAN 2026" in a statement written in capitals is a date, not an Assam plate.
WRITTEN_DATE = re.compile(r'^[A-Z]{2}\s+\d{1,2}\s+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(?:19|20)\d{2}$')

PATTERNS = {
    # Written 9876543210, 98765 43210 or 987-654-3210, alone or after +91, 91 or 0; and + with another country's number.
    'mobile': r'(?<![\w+])(?:(?:\+|00)91[-.\s]?0?|91[-.\s]?|0[-.\s]?)?[6-9](?:\d{4}[-.\s]?\d{5}|\d{2}[-.\s]?\d{3}[-.\s]?\d{4})(?!\d)|(?<![\w+])\+(?!91)[1-9]\d{7,14}(?!\d)',
    # Found by identifiers.find_aadhaar; listed here to keep its place when findings overlap.
    'aadhaar': None,
    'imei': r'\b\d{15}\b',
    'pan': r'\b[A-Z]{5}[0-9]{4}[A-Z]\b',
    'ifsc': r'\b[A-Z]{4}0[A-Z0-9]{6}\b',
    'upi': r'\b[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}\b',
    'bank_account': r'(?<!\+)\b\d{9,18}\b',
    'ipv4': r'\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b',
    'ipv6': r'\b(?:[A-F0-9]{1,4}:){7}[A-F0-9]{1,4}\b',
    'email': r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,7}\b',
    # Without http or www, only a known ending makes it an address: "N.C.R.B" and "P.S." are not.
    'url': r'\b(?:(?:https?://|www\.)[-a-z0-9@:%._+~#=]{1,256}\.[a-z0-9]{2,24}'
           r'|(?<![@.\w-])(?:[a-z0-9-]{2,63}\.)+(?:com|in|org|net|gov|nic|info|co|io|app|me|xyz|online|site|shop|store|biz|live|link|ly|top|club|tech))\b(?!@)(?:[/?#][-a-z0-9()@:%_+.~#?&/=]*)?',
    'crypto': r'\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,39}\b|\b0x[a-fA-F0-9]{40}\b|\bT[A-Za-z1-9]{33}\b',
    'vehicle': rf'\b(?:{INDIAN_STATES}[-\s]?\d{{1,2}}[-\s]?{SERIES}[-\s]?\d{{4}}|(?:\d{{2}}[-\s]?)?BH[-\s]?\d{{4}}[-\s]?[A-Z]{{1,2}})\b',
    'fir': r'\bFIR\s*(?:NO\.?|Number)?\s*\d{1,4}\s*/\s*\d{2,4}\b',
    'law_section': r'\b(?:u/s|section|sec\.?)\s*\d{1,3}[A-Z]?(?:\s*of\s*[A-Za-z\s]+)?\b',
    'amount': r'(?:(?<![^\W\d_])(?:rs\.?|rupees)|₹|\$)\s*\d+(?:,\d+)*(?:\.\d+)?|\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:rs\.?|rupees)(?![^\W\d_])',
    'date': r'\b(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})\b',
}

ACCOUNT_WORD = re.compile(r'\b(?:account|a/c|acct|acc|bank)\b|खात|बैंक|बँक|ખાત|બેંક|બેન્ક', re.IGNORECASE)

# Plates are written in capitals; in any other case these letters are ordinary words.
CASE_SENSITIVE = {'vehicle'}

def normalize_plate(plate: str) -> str:
    """One spelling for one vehicle: no spaces or hyphens, and Delhi's 'DL 03 C' as 'DL 3 C'."""
    return re.sub(r'^DL0(?=\d)', 'DL', re.sub(r'[-\s]', '', plate))

def misread_plates(text: str, taken) -> list:
    """
    Plates where a scan gave the letter O or I in place of the digit 0 or 1. The text is reported as it
    stands in the file, with the corrected plate beside it and less confidence than a clean reading.
    """
    found = []
    for match in re.finditer(MISREAD_PLATE, text):
        state, office, series, number = match.groups()
        if any(match.start() < end and start < match.end() for start, end in taken):
            continue
        # Enough real digits must remain, or ordinary capitals would pass for a plate.
        if not re.search(r'\d', office) or len(re.findall(r'\d', number)) < 2:
            continue
        digits = str.maketrans('OI', '01')
        if WRITTEN_DATE.match(match.group(0).translate(digits)):
            continue
        found.append({
            "start": match.start(),
            "end": match.end(),
            "text": match.group(0),
            "label": "vehicle",
            "normalized": normalize_plate(state + office.translate(digits) + series + number.translate(digits)),
            "confidence": 0.7,
            "source": "rule",
        })
    return found

def extract_rules(text: str) -> Dict[str, Any]:
    entities = []
    aadhaar_spans = find_aadhaar(text)

    # Extract based on regex patterns
    for label, pattern in PATTERNS.items():
        if label == 'aadhaar':
            for start, end in aadhaar_spans:
                entities.append({
                    "start": start,
                    "end": end,
                    "text": display_aadhaar(text[start:end]),
                    "label": label,
                    "normalized": mask_aadhaar(text[start:end]),
                    "confidence": 1.0,
                    "source": "rule"
                })
            continue

        flags = 0 if label in CASE_SENSITIVE else re.IGNORECASE
        for match in re.finditer(pattern, text, flags):
            val = match.group(0)
            start, end = match.start(), match.end()

            # An Aadhaar number is never also a telephone or account number.
            if label in ('mobile', 'bank_account') and any(start < e and s < end for s, e in aadhaar_spans):
                continue

            # Officers' numbers have nine or ten digits as well, so a number that short needs the word beside it.
            if label == 'bank_account' and len(val) <= 10 and not ACCOUNT_WORD.search(text[max(0, start - 60):start]):
                continue

            normalized = None
            if label == 'imei':
                if not validate_luhn(val): continue
            elif label == 'mobile':
                normalized = normalize_mobile(val)
            elif label == 'vehicle':
                if WRITTEN_DATE.match(val): continue
                normalized = normalize_plate(val)
            elif label == 'date':
                parsed = dateparser.parse(val)
                if parsed:
                    normalized = parsed.isoformat()
                else:
                    continue

            entities.append({
                "start": start,
                "end": end,
                "text": val,
                "label": label,
                "normalized": normalized or val,
                "confidence": 1.0,
                "source": "rule"
            })

    clean = [(e["start"], e["end"]) for e in entities if e["label"] == "vehicle"]
    entities += misread_plates(text, clean)

    kin_entities, relations = kinship(text)
    entities += kin_entities
    hindi_entities, hindi_relations = hindi_kinship(text)
    entities += hindi_entities
    relations += hindi_relations
    relations += action_relations(text)
    for relation in relations:
        for field in ("subject", "object", "evidenceSpan"):
            relation[field] = redact(relation[field])

    return {"entities": redact_entities(entities), "relations": relations}

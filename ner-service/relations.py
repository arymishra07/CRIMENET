"""Who is linked to whom, read from fixed sentence shapes."""
import re

KINSHIP_PATTERN = r'\b([A-Za-z]+(?:\s+[A-Za-z]+){0,2}?)\s+(S/o|D/o|W/o|R/o)\s+([A-Za-z]+(?:\s+[A-Za-z]+){0,2}?)\b'
KINSHIP_PREDICATES = {"S/o": "son_of", "D/o": "daughter_of", "W/o": "wife_of", "R/o": "resident_of"}

# Names are told apart from ordinary words by their capital letter; the verbs may be in any case.
_HONORIFIC = r"(?:Mr|Mrs|Ms|Dr|Smt|Shri|Sh|Md|Mohd)\."
_TOKEN = rf"(?:{_HONORIFIC}|[A-Z]\.|[A-Z][A-Za-z'’]+)"
_NAME = rf"{_TOKEN}(?:[ \t]+{_TOKEN}){{0,5}}"
_PHONE = r"(?:\+91[-\s]?)?[6-9]\d{4}[-\s]?\d{5}(?!\d)"
_PARTY = rf"(?:{_PHONE}|{_NAME})"
# Words police statements put in front of a name.
_LEAD = r"(?:(?i:one|accused|co-accused|(?:his|her|their)\s+(?:friend|brother|associate))\s+)?"
_ADVERBS = r"(?:(?i:had|has|also|then|later|again|repeatedly)\s+){0,2}"

CALLED_PATTERN = re.compile(
    rf"(?<![\w+])(?P<subject>{_PARTY})\s+{_ADVERBS}(?i:called)(?:\s+(?i:up))?\s+"
    rf"{_LEAD}(?P<object>{_PARTY})"
)

_MONEY_WORDS = (
    r"(?:(?i:the|an|a|some|sum|of|total|money|funds|fund|cash|amount|rs\.|rs|inr|rupees|lakhs|lakh"
    r"|crores|crore|thousand)(?![A-Za-z])|₹|\d[\d,]*(?:\.\d+)?(?:/-)?)"
)
TRANSFER_PATTERN = re.compile(
    rf"(?<![\w+])(?P<subject>{_PARTY})\s+{_ADVERBS}(?i:transferred)\s+"
    rf"(?P<what>(?:{_MONEY_WORDS}[ \t]*){{1,8}}?)"
    r"(?:(?i:via|through|from|by)[ \t]+(?:[\w'’]+[ \t]+){1,3}?)?"
    r"(?i:to)\s+(?:(?i:(?:the\s+)?account\s+of)\s+)?"
    rf"{_LEAD}(?P<object>{_PARTY})"
)
# "transferred the case to Delhi" is not a payment.
_IS_MONEY = re.compile(r"(?i)money|fund|cash|amount|\brs\b|inr|rupee|₹|lakh|crore|\d{3}")

# A full stop ends the sentence unless it is inside a time or after an initial.
_PLACE_CHAR = r"(?:[^.!?;\n]|\.(?=\w)|(?<=\b[A-Z])\.)"
SEEN_PATTERN = re.compile(
    rf"(?<![\w+])(?P<subject>{_NAME})\s+"
    r"(?:(?i:was|is|were|has\s+been|had\s+been)\s+)?(?:(?i:last|later|also)\s+)?"
    rf"(?i:seen)\s+(?i:at|near|in)\s+(?P<place>{_PLACE_CHAR}{{1,80}}?)\s+(?i:with)\s+"
    rf"{_LEAD}(?P<object>{_NAME})(?![ \t]*[-\d])"
)
_TIME_TAIL = re.compile(r"(?i)(?:^|[\s,]+)(?:on|around|about|during|yesterday|today|tonight|last\s+night)\b.*$")
_CLOCK = re.compile(r"(?i)^\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|hours|hrs)\b")

_AUXILIARIES = {"was", "is", "were", "has", "had", "have", "been", "also", "then", "later", "last", "again"}
_NOT_NAMES = _AUXILIARIES | set("""
    he she they it i we you him her them his hers their the a an this that these those who whom which
    someone somebody nobody not never and but or when while after before on at in near with to from
    yesterday today tonight monday tuesday wednesday thursday friday saturday sunday january february
    march april may june july august september october november december jan feb mar apr jun jul aug
    sep oct nov dec accused complainant victim witness suspect one unknown person called seen
    transferred rs inr
""".split())


def _word(token: str) -> str:
    return token.strip(".'’").lower()


def _subject(raw: str) -> str:
    """The name right before the verb; empty when only a pronoun or other word stands there."""
    tokens = raw.split()
    while tokens and _word(tokens[-1]) in _AUXILIARIES:
        tokens.pop()
    for i in range(len(tokens) - 1, -1, -1):
        if _word(tokens[i]) in _NOT_NAMES:
            tokens = tokens[i + 1:]
            break
    return " ".join(tokens)


def _object(raw: str) -> str:
    """The name right after the verb, cut at the first word that is not part of a name."""
    name = []
    for token in raw.split():
        if _word(token) in _NOT_NAMES:
            break
        name.append(token)
    return re.sub(r"['’]s$", "", " ".join(name))


def _place(raw: str) -> str:
    """The location alone: clock times and dates said along with it are dropped."""
    for part in re.split(r"(?i)\s+(?:at|near|in)\s+", raw.strip()):
        part = _TIME_TAIL.sub("", part).strip(" ,")
        if part and not _CLOCK.match(part):
            return re.sub(r"(?i)^the\s+", "", part)
    return ""


def _relation(subject, predicate, obj, match):
    return {
        "subject": subject,
        "predicate": predicate,
        "object": obj,
        "evidenceSpan": match.group(0),
        "confidence": 0.8,
    }


def action_relations(text: str):
    relations = []
    for match in CALLED_PATTERN.finditer(text):
        subject, obj = _subject(match["subject"]), _object(match["object"])
        if subject and obj:
            relations.append(_relation(subject, "called", obj, match))
    for match in TRANSFER_PATTERN.finditer(text):
        subject, obj = _subject(match["subject"]), _object(match["object"])
        if subject and obj and _IS_MONEY.search(match["what"]):
            relations.append(_relation(subject, "transferred_money_to", obj, match))
    for match in SEEN_PATTERN.finditer(text):
        subject, obj, place = _subject(match["subject"]), _object(match["object"]), _place(match["place"])
        if not subject:
            continue
        if place:
            relations.append(_relation(subject, "seen_at", place, match))
        if obj:
            relations.append(_relation(subject, "seen_with", obj, match))
    return relations


def kinship(text: str):
    """(entities, relations) for "Ravi S/o Ramesh" and the like."""
    entities, relations = [], []
    for match in re.finditer(KINSHIP_PATTERN, text, re.IGNORECASE):
        person, rel_type, related_person = match.groups()
        start = match.start()
        person, related_person = person.strip(), related_person.strip()

        entities.append({"start": start, "end": start+len(person), "text": person, "label": "person", "normalized": person, "confidence": 0.9, "source": "rule"})
        entities.append({"start": match.start(3), "end": match.end(3), "text": related_person, "label": "person", "normalized": related_person, "confidence": 0.9, "source": "rule"})

        relations.append({
            "subject": person,
            "predicate": KINSHIP_PREDICATES.get(rel_type.capitalize(), rel_type),
            "object": related_person,
            "evidenceSpan": match.group(0),
            "confidence": 0.9
        })
    return entities, relations

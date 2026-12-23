"""
People named the way Hindi police statements name them: "रमेश कुमार पुत्र सोहन लाल निवासी ...".

The word for the relation stands between two names. A name is up to three words and ends at any
ordinary word, so "मेरी पत्नी घर पर थी" and "राम की पत्नी" name nobody here.
"""
import re

RELATIONS = {
    "पुत्र": "son_of", "सुपुत्र": "son_of", "पुत्री": "daughter_of", "सुपुत्री": "daughter_of", "पत्नी": "wife_of",
    "s/o": "son_of", "d/o": "daughter_of", "w/o": "wife_of",
}
_WORD = r"[\u0900-\u0963\u0970-\u097f]+"
_LINK = re.compile(r"(?<![^\s,(])(" + "|".join(sorted(RELATIONS, key=len, reverse=True)) + r")(?=[\s.])\.?", re.IGNORECASE)
_TITLES = {"श्री", "श्रीमती", "श्रीमान", "स्व", "स्वर्गीय", "कुमारी", "डॉ", "मो"}
# Words that stand next to a name in a statement and are not part of it.
_NOT_NAMES = _TITLES | set("""
    प्रार्थी प्रार्थिनी प्रार्थना प्रार्थीगण वादी वादिनी आवेदक आवेदिका पीड़ित पीड़िता अभियुक्त अभियुक्ता आरोपी विपक्षी मुल्जिम गवाह साक्षी
    निवासी निवासिनी ग्राम थाना जिला जनपद पोस्ट मोहल्ला वार्ड उम्र आयु वर्ष जाति पेशा व्यवसाय मोबाइल नाम नामक पता अज्ञात
    मैं मेरा मेरी मेरे मुझे हम हमारा हमारी हमारे वह वे यह ये उस उसका उसकी उसके उनका उनकी उनके इस इसका इसकी इसके अपना अपनी अपने
    का की के को से में पर ने तक और एवं व तथा या कि जो जिस जिसका जिसकी जिसके भी ही तो है हैं था थी थे हो हुआ हुई हुए गया गई गए
    एक दो तीन चार पांच दोनों साथ दिनांक समय आज कल रात दिन सुबह शाम घर बाहर अंदर पास निवेदन महोदय बताया कहा नहीं अब जब तब फिर वहां यहां
    पिता माता पति पत्नी पुत्र पुत्री सुपुत्र सुपुत्री भाई बहन बेटा बेटी
""".split())
MAX_WORDS = 3


def _name(words: list) -> list:
    """The words up to the first that is not part of a name; more than a name holds is a sentence."""
    name = []
    for word in words:
        if word[0] in _NOT_NAMES:
            break
        name.append(word)
        if len(name) > MAX_WORDS:
            return []
    # One letter on its own is a scrap of the scan.
    return name if any(len(word[0]) > 1 for word in name) else []


def _words(text: str, start: int, end: int) -> list:
    return [(m.group(0), start + m.start(), start + m.end()) for m in re.finditer(_WORD, text[start:end])]


def _before(text: str, end: int) -> list:
    piece = max(text.rfind(c, 0, end) for c in ",;:।()") + 1
    return _name(_words(text, piece, end)[::-1])[::-1]


def _after(text: str, start: int) -> list:
    stop = re.search(r"[,;:।()\d]|[A-Za-z]", text[start:])
    words = _words(text, start, start + stop.start() if stop else len(text))
    while words and words[0][0] in _TITLES:
        words.pop(0)
    return _name(words)


def _person(text: str, name: list) -> dict:
    start, end = name[0][1], name[-1][2]
    plain = " ".join(word for word, _, _ in name)
    return {"start": start, "end": end, "text": text[start:end], "label": "person", "normalized": plain, "confidence": 0.8, "source": "rule"}


def hindi_kinship(text: str):
    """(entities, relations) for each pair of names with a relation between them."""
    entities, relations = [], []
    for link in _LINK.finditer(text):
        one, other = _before(text, link.start()), _after(text, link.end())
        if not one or not other:
            continue
        person, relative = _person(text, one), _person(text, other)
        entities += [person, relative]
        relations.append({
            "subject": person["normalized"], "predicate": RELATIONS[link.group(1).lower()], "object": relative["normalized"],
            "evidenceSpan": text[person["start"]:relative["end"]], "confidence": 0.8,
        })
    return entities, relations

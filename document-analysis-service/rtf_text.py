"""Text and pictures of a rich text file (.rtf), read by its control words."""
import re

TOKEN = re.compile(rb"\\([a-zA-Z]{1,32})(-?\d{1,10})?[ ]?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|[\r\n]+|([^\\{}\r\n]+)", re.S)
CODE_PAGES = {0: 1252, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256,
              186: 1257, 204: 1251, 222: 874, 238: 1250}
# Parts that are not text of the document.
SKIPPED = {b"fonttbl", b"colortbl", b"stylesheet", b"info", b"filetbl", b"listtable", b"listoverridetable", b"revtbl", b"rsidtbl", b"generator",
           b"themedata", b"colorschememapping", b"datastore", b"latentstyles", b"xmlnstbl", b"nonshppict", b"fldinst", b"objdata", b"pntext",
           b"bkmkstart", b"bkmkend", b"mmathPr", b"wgrffmtfilter", b"shprslt"}
# Not text either, but a picture or the better form of the text may stand inside.
PASSED = {b"upr", b"sp"}
OPENED = {b"shppict", b"ud", b"shptxt", b"shpinst"}
BESIDE = {b"header": "Header or footer", b"headerl": "Header or footer", b"headerr": "Header or footer", b"headerf": "Header or footer",
          b"footer": "Header or footer", b"footerl": "Header or footer", b"footerr": "Header or footer", b"footerf": "Header or footer",
          b"footnote": "Footnote", b"annotation": "Comment"}
SIGNS = {b"par": "\n", b"line": "\n", b"sect": "\n\n", b"page": "\n\n", b"row": "\n", b"cell": "\t", b"nestcell": "\t", b"nestrow": "\n", b"tab": "\t",
         b"emdash": "\u2014", b"endash": "\u2013", b"lquote": "\u2018", b"rquote": "\u2019", b"ldblquote": "\u201c", b"rdblquote": "\u201d",
         b"bullet": "\u2022", b"emspace": " ", b"enspace": " ", b"qmspace": " "}


def _codec(page: int) -> str:
    return "mac_roman" if page == 10000 else f"cp{page}"


class _State:
    """What holds inside one pair of braces."""

    def __init__(self, before=None):
        # 0: text is taken. 1: only a picture or an opened part inside is. 2: nothing is.
        self.skip = before.skip if before else 0
        self.page = before.page if before else None
        self.after = before.after if before else 1
        self.out = before.out if before else None
        self.star = False
        self.picture = None


class _Reader:
    def __init__(self):
        self.main, self.beside, self.pictures, self.others = [], [], [], 0
        self.page, self.fonts, self.font, self.in_fonts = 1252, {}, None, 0
        self.bytes, self.skip_letters = bytearray(), 0
        self.state = _State()
        self.state.out = self.main

    def flush(self) -> None:
        if not self.bytes:
            return
        try:
            text = bytes(self.bytes).decode(_codec(self.state.page or self.page), "replace")
        except LookupError:
            text = bytes(self.bytes).decode("cp1252", "replace")
        self.bytes.clear()
        self.state.out.append(text)

    def put(self, text: str) -> None:
        self.flush()
        self.state.out.append(text)

    def letters(self, raw: bytes) -> None:
        if self.state.picture is not None:
            self.state.picture["hex"].append(raw)
            return
        if self.skip_letters:
            taken = min(self.skip_letters, len(raw))
            self.skip_letters -= taken
            raw = raw[taken:]
        if raw and not self.state.skip:
            self.bytes += raw

    def word(self, name: bytes, value) -> None:
        state = self.state
        if self.in_fonts and name in (b"f", b"fcharset"):
            if name == b"f":
                self.font = value
            else:
                self.fonts[self.font] = CODE_PAGES.get(value, None)
        elif name == b"ansicpg":
            self.page = value or 1252
        elif name == b"mac":
            self.page = 10000
        elif name in BESIDE and not state.skip:
            self.flush()
            state.out, state.star = [], False
            self.beside.append((BESIDE[name], state.out))
        elif name in PASSED:
            state.skip = max(state.skip, 1)
        elif name in SKIPPED:
            state.skip = 2
            if name == b"fonttbl":
                self.in_fonts = len(self.stack)
        elif name in OPENED:
            state.skip, state.star = state.skip if state.skip == 2 else 0, False
        elif state.star:
            state.skip, state.star = 2, False
        elif name == b"pict" and state.skip < 2:
            state.picture = {"hex": [], "raw": b"", "kind": None}
        elif state.picture is not None:
            if name in (b"pngblip", b"jpegblip", b"emfblip", b"wmetafile", b"dibitmap", b"wbitmap", b"macpict", b"pmmetafile"):
                state.picture["kind"] = name
        elif state.skip:
            return
        elif name == b"uc":
            state.after = max(0, value or 0)
        elif name == b"u" and value is not None:
            self.put(chr(value % 65536))
            self.skip_letters = state.after
        elif name in (b"f", b"af"):
            if name == b"f":
                self.flush()
                state.page = self.fonts.get(value)
        elif name in (b"plain", b"pard"):
            if name == b"plain":
                self.flush()
                state.page = None
        elif name in SIGNS:
            self.put(SIGNS[name])

    def close(self, state) -> None:
        if state.picture is None:
            return
        raw = state.picture["raw"]
        if not raw:
            digits = re.sub(rb"[^0-9a-fA-F]", b"", b"".join(state.picture["hex"]))
            raw = bytes.fromhex(digits[:len(digits) // 2 * 2].decode("ascii"))
        ending = "png" if raw.startswith(b"\x89PNG") else "jpg" if raw.startswith(b"\xff\xd8") else None
        if ending:
            self.pictures.append([ending, raw])
        elif raw:
            self.others += 1

    def read(self, contents: bytes) -> None:
        self.stack, at = [], 0
        while at < len(contents):
            match = TOKEN.match(contents, at)
            if match is None:
                at += 1
                continue
            at = match.end()
            name, number, byte, sign, brace, letters = match.groups()
            if name:
                value = int(number) if number else None
                if name == b"bin":
                    raw = contents[at:at + max(0, value or 0)]
                    at += len(raw)
                    if self.state.picture is not None:
                        self.state.picture["raw"] += raw
                    continue
                self.word(name, value)
            elif byte:
                self.letters(bytes.fromhex(byte.decode("ascii")))
            elif sign:
                if sign == b"*":
                    self.state.star = True
                elif sign in b"\r\n":
                    self.word(b"par", None)
                elif not self.state.skip and self.state.picture is None:
                    kept = {b"~": " ", b"_": "-", b"-": ""}.get(sign)
                    self.put(kept) if kept is not None else self.letters(sign) if sign in b"\\{}" else None
            elif brace == b"{":
                self.flush()
                self.stack.append(self.state)
                self.state = _State(self.state)
            elif brace == b"}":
                self.flush()
                self.close(self.state)
                if self.in_fonts and len(self.stack) <= self.in_fonts:
                    self.in_fonts = 0
                if not self.stack:
                    break
                self.state = self.stack.pop()
            elif letters:
                self.letters(letters)
        self.flush()
        self.cut = bool(self.stack)


def read_rtf(contents: bytes) -> tuple:
    """(text, what is only beside it, pictures, pictures of another kind, whether the file stops in the middle)."""
    reader = _Reader()
    reader.read(contents)
    join = lambda parts: "".join(parts).encode("utf-16", "surrogatepass").decode("utf-16", "replace").replace("\0", "")
    beside = [(label, join(parts).strip()) for label, parts in reader.beside if join(parts).strip()]
    return join(reader.main), beside, reader.pictures, reader.others, reader.cut

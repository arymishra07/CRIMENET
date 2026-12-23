"""
What kind of recording a file is, by its first bytes. The server has the same table (server/src/evidence/media/
media-types.ts); what is taken there has to be read here. FFmpeg is told the kind and never guesses one.
"""
import re
from typing import NamedTuple


class Kind(NamedTuple):
    name: str       # as the report gives it
    reader: str     # FFmpeg's name for what takes such a file apart


MP4, MOV, PHONE, M4A = (Kind(name, "mov") for name in ("mp4", "mov", "3gp", "m4a"))
WAV, AVI, FLAC, AMR, AIFF, CAF, FLV = (Kind(name, name) for name in ("wav", "avi", "flac", "amr", "aiff", "caf", "flv"))
MP3, AAC, OGG = Kind("mp3", "mp3"), Kind("aac", "aac"), Kind("ogg", "ogg")
MATROSKA, WEBM = Kind("matroska", "matroska"), Kind("webm", "matroska")
ASF, STREAM, MPEG, DAV = Kind("asf", "asf"), Kind("mpegts", "mpegts"), Kind("mpeg", "mpeg"), Kind("dav", "dhav")
# Only pictures one after another, without a container: exports of camera recorders. Such a file states no times.
RAW_MPEG, RAW_H264, RAW_H265 = Kind("raw mpeg", "mpegvideo"), Kind("raw h264", "h264"), Kind("raw h265", "hevc")
WITHOUT_TIMES = (RAW_MPEG, RAW_H264, RAW_H265)

ASF_START = bytes.fromhex("3026b2758e66cf11a6d900aa0062ce6c")
PICTURES = re.compile(rb"(hei|hev|mif|msf|avi[fs]|crx)")
OLD_BOXES = (b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot")
BEGINNINGS = (
    (b"#!AMR", AMR), (b"OggS", OGG), (b"fLaC", FLAC), (b"\x00\x00\x01\xba", MPEG), (b"IMKH", MPEG), (b"FLV\x01", FLV), (b"caff", CAF),
    (b"DHAV", DAV), (b"DAHUA", DAV), (ASF_START, ASF))


def _boxed(head: bytes) -> Kind | None:
    box, brand = head[4:8], head[8:12]
    if box == b"ftyp":
        if PICTURES.match(brand):
            return None
        return MOV if brand == b"qt  " else PHONE if brand.startswith(b"3g") else M4A if brand in (b"M4A ", b"M4B ") else MP4
    return MOV if box in OLD_BOXES and min(head[:4]) < 9 else None


def _plain_sound(head: bytes) -> Kind | None:
    first, second, third = head[:3]
    if first != 0xFF or second & 0xE0 != 0xE0:
        return None
    if second & 0xF6 == 0xF0:
        return AAC if third >> 2 & 0x0F < 13 else None
    good = second >> 3 & 3 != 1 and second >> 1 & 3 in (1, 2) and third >> 4 not in (0, 15) and third >> 2 & 3 != 3
    return MP3 if good else None


def _bare(head: bytes) -> Kind | None:
    """A stream that begins with the description of its pictures. Kinds are told by the first block after 00 00 01."""
    at = 4 if head[:4] == b"\0\0\0\1" else 3 if head[:3] == b"\0\0\1" else 0
    if not at:
        return None
    first, second = head[at], head[at + 1]
    if first == 0xB3:
        return RAW_MPEG
    if first in (0x40, 0x42, 0x46) and second == 1:
        return RAW_H265
    return RAW_H264 if first in (0x27, 0x47, 0x67) or (first == 9 and head[at + 2:at + 5] in (b"\0\0\0", b"\0\0\1")) else None


def kind_of(path: str) -> Kind | None:
    with open(path, "rb") as file:
        head = file.read(4096)
        if len(head) < 12:
            return None
        if head[:3] == b"ID3" and head[3] < 0x10 and head[4] < 0x10:
            # Titles and a picture come first. What follows them is nearly always MP3, sometimes AAC.
            length = sum((byte & 0x7F) << shift for byte, shift in zip(head[6:10], (21, 14, 7, 0)))
            file.seek(10 + length)
            return _plain_sound(file.read(3).ljust(3, b"\0")) or MP3
    if head[:4] in (b"RIFF", b"RF64", b"BW64"):
        return {b"WAVE": WAV, b"AVI ": AVI}.get(head[8:12])
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return WEBM if b"webm" in head[:512] else MATROSKA if b"matroska" in head[:512] else None
    if head[:4] == b"FORM" and head[8:12] in (b"AIFF", b"AIFC"):
        return AIFF
    for start, kind in BEGINNINGS:
        if head.startswith(start):
            return kind
    for start, size in ((0, 188), (4, 192)):
        if len(head) > start + 2 * size and all(head[start + n * size] == 0x47 for n in range(3)):
            return STREAM
    return _boxed(head) or _bare(head) or _plain_sound(head)

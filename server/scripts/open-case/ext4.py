"""Reads files out of an ext4 image without mounting it and without running anything from it."""
import struct

EXTENTS, INLINE, ROOT = 0x80000, 0x10000000, 2


class Ext4:
    def __init__(self, read_at):
        """`read_at(place, length)` gives the bytes of the partition; places nobody wrote are zeros."""
        self._at = read_at
        block = read_at(1024, 1024)
        if struct.unpack_from("<H", block, 56)[0] != 0xEF53:
            raise ValueError("not an ext4 file system")
        self.size = 1024 << struct.unpack_from("<I", block, 24)[0]
        self.per_group = struct.unpack_from("<I", block, 40)[0]
        self.inode_size = struct.unpack_from("<H", block, 88)[0]
        wide = struct.unpack_from("<I", block, 96)[0] & 0x80
        self.descriptor = struct.unpack_from("<H", block, 254)[0] if wide else 32
        self.table = (struct.unpack_from("<I", block, 20)[0] + 1) * self.size

    def _inode(self, number):
        group, index = divmod(number - 1, self.per_group)
        entry = self._at(self.table + group * self.descriptor, self.descriptor)
        first = struct.unpack_from("<I", entry, 8)[0]
        if self.descriptor >= 64:
            first |= struct.unpack_from("<I", entry, 40)[0] << 32
        return self._at(first * self.size + index * self.inode_size, self.inode_size)

    def _runs(self, node):
        """(first block in the file, blocks, first block on the disk) of an extent tree."""
        magic, entries, _, depth = struct.unpack_from("<HHHH", node)
        if magic != 0xF30A:
            raise ValueError("damaged extent tree")
        for i in range(entries):
            at = 12 + 12 * i
            if depth:
                low, high = struct.unpack_from("<IH", node, at + 4)
                yield from self._runs(self._at((high << 32 | low) * self.size, self.size))
            else:
                first, count, high, low = struct.unpack_from("<IHHI", node, at)
                if count <= 32768:  # Longer means reserved but never written.
                    yield first, count, high << 32 | low

    def _pointers(self, area, blocks):
        """The same for an inode with plain block numbers."""
        def leaf(number, depth):
            if depth == 0:
                yield number
                return
            inner = struct.unpack(f"<{self.size // 4}I", self._at(number * self.size, self.size)) if number else (0,) * (self.size // 4)
            for each in inner:
                yield from leaf(each, depth - 1)
        place = 0
        numbers = struct.unpack("<15I", area)
        for index, number in enumerate(numbers):
            for found in leaf(number, max(0, index - 11)):
                if place >= blocks:
                    return
                if found:
                    yield place, 1, found
                place += 1

    def read(self, number):
        inode = self._inode(number)
        flags = struct.unpack_from("<I", inode, 32)[0]
        length = struct.unpack_from("<I", inode, 4)[0] | struct.unpack_from("<I", inode, 108)[0] << 32
        if flags & INLINE:
            raise ValueError("inline files are not supported")
        blocks = -(-length // self.size)
        found = bytearray(length)
        runs = self._runs(inode[40:100]) if flags & EXTENTS else self._pointers(inode[40:100], blocks)
        for first, count, disk in runs:
            part = self._at(disk * self.size, count * self.size)
            start = first * self.size
            if start < length:
                found[start:start + len(part)] = part[:length - start]
        return bytes(found[:length])

    def folder(self, number):
        data, at = self.read(number), 0
        while at + 8 <= len(data):
            inode, step, size, kind = struct.unpack_from("<IHBB", data, at)
            if step < 8:
                break
            name = data[at + 8:at + 8 + size].decode("utf-8", "replace")
            if inode and name not in (".", ".."):
                yield name, inode, kind
            at += step

    def walk(self, number=ROOT, path=""):
        """(path, inode) of every ordinary file."""
        for name, inode, kind in self.folder(number):
            if kind == 2:
                yield from self.walk(inode, f"{path}/{name}")
            elif kind == 1:
                yield f"{path}/{name}", inode

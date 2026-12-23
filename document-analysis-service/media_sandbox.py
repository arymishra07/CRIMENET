"""
Starts FFmpeg or FFprobe for one stored recording, locked down by the kernel:

    python -I media_sandbox.py <seconds> <most bytes per output file> <recording> <output folder> <program> [arguments]

The program may read that recording, write in that folder, and nothing else: no other file, no network, no look at
another process, and no more time or memory than one recording needs. If the kernel cannot promise this, the
program is not started (exit code 97). Linux only; needs Landlock (kernel 5.13 or newer).
"""
import ctypes
import errno
import os
import platform
import struct
import sys

NOT_LOCKED = 97
MAX_MEMORY_BYTES = 2 * 1024 * 1024 * 1024
MAX_OPEN_FILES = 32

# Landlock, the same numbers on every processor. All rights of its first version are handled, so what is not
# allowed below is refused.
CREATE_RULESET, ADD_RULE, RESTRICT_SELF = 444, 445, 446
EXECUTE, WRITE_FILE, READ_FILE, READ_DIR = 1 << 0, 1 << 1, 1 << 2, 1 << 3
MAKE_FILE = 1 << 8
ALL_RIGHTS = (1 << 13) - 1

# (audit architecture, system calls refused): socket, socketpair, ptrace, process_vm_readv, process_vm_writev,
# io_uring_setup (it can open sockets by itself) and pidfd_getfd.
REFUSED_CALLS = {
    "x86_64": (0xC000003E, (41, 53, 101, 310, 311, 425, 438)),
    "aarch64": (0xC00000B7, (198, 199, 117, 270, 271, 425, 438)),
}
PR_SET_NO_NEW_PRIVS, PR_SET_SECCOMP, SECCOMP_MODE_FILTER = 38, 22, 2

libc = ctypes.CDLL(None, use_errno=True) if sys.platform == "linux" else None


def must(result: int) -> int:
    if result < 0:
        raise OSError(ctypes.get_errno(), "The kernel refused a lock")
    return result


def allow_only(paths: dict) -> None:
    """`paths` maps a file or folder to what may be done with it."""
    handled = ctypes.c_uint64(ALL_RIGHTS)
    rules = must(libc.syscall(CREATE_RULESET, ctypes.byref(handled), ctypes.sizeof(handled), 0))
    for path, rights in paths.items():
        place = os.open(path, os.O_PATH | os.O_CLOEXEC)
        rule = ctypes.create_string_buffer(struct.pack("=Qi", rights, place))
        must(libc.syscall(ADD_RULE, rules, 1, rule, 0))
        os.close(place)
    must(libc.syscall(RESTRICT_SELF, rules, 0))
    os.close(rules)


class Program(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("steps", ctypes.c_void_p)]


def refuse_calls() -> None:
    architecture, calls = REFUSED_CALLS[platform.machine()]
    load, equal, at_least, answer = 0x20, 0x15, 0x35, 0x06
    allowed, refused, killed = 0x7FFF0000, 0x00050000 | errno.EACCES, 0x80000000
    last = len(calls)  # steps from the first comparison to the one that allows the call
    steps = [(load, 0, 0, 4), (equal, 1, 0, architecture), (answer, 0, 0, killed), (load, 0, 0, 0)]
    # Numbers this high are a second way to name the same calls on x86_64.
    steps.append((at_least, last + 1, 0, 0x40000000))
    steps += [(equal, last - i, 0, call) for i, call in enumerate(calls)]
    steps += [(answer, 0, 0, allowed), (answer, 0, 0, refused)]
    code = ctypes.create_string_buffer(b"".join(struct.pack("=HBBI", *step) for step in steps))
    program = Program(len(steps), ctypes.cast(code, ctypes.c_void_p))
    must(libc.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ctypes.byref(program), 0, 0))


def lock_down(seconds: int, most_bytes: int, paths: dict) -> None:
    import resource

    for limit, value in (
        (resource.RLIMIT_AS, MAX_MEMORY_BYTES), (resource.RLIMIT_CPU, seconds), (resource.RLIMIT_FSIZE, most_bytes),
        (resource.RLIMIT_NOFILE, MAX_OPEN_FILES), (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(limit, (value, value))
    must(libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0))
    allow_only(paths)
    refuse_calls()


def main() -> None:
    seconds, most_bytes, recording, folder, program = sys.argv[1:6]
    try:
        lock_down(int(seconds), int(most_bytes), {
            program: EXECUTE | READ_FILE,
            recording: READ_FILE,
            folder: READ_FILE | READ_DIR | WRITE_FILE | MAKE_FILE,
        })
        os.execve(program, [program, *sys.argv[6:]], {})
    except Exception as error:
        print(f"Not started: {type(error).__name__}", file=sys.stderr)
        sys.exit(NOT_LOCKED)


if __name__ == "__main__":
    main()

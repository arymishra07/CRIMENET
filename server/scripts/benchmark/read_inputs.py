"""Gives every invented file to one version of the document service, over HTTP inside the container, and keeps what it
answered. It knows no expected result. The service folder of that version is mounted at /app.

    python read_inputs.py <folder> <label>        reads <folder>/jobs-*.json, writes <folder>/answers-<label>.json

STAND-IN: the file store is a folder. Everything else is the service as it runs. Whoever tries to reach another machine
is counted before the attempt is made; the container has no network anyway.
"""
import glob
import json
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request

sys.path.insert(0, "/app")
folder, label = sys.argv[1:3]
KEY = "benchmark-only"
os.environ["INTERNAL_SERVICE_KEY"] = KEY

LOCAL = {"127.0.0.1", "::1", "localhost", "0.0.0.0", None, ""}
outbound: list = []


def watch(event, args):
    host = None
    if event == "socket.connect":
        host = args[1][0] if isinstance(args[1], tuple) else None
    elif event == "socket.getaddrinfo":
        host = args[0].decode() if isinstance(args[0], bytes) else args[0]
    if host not in LOCAL:
        outbound.append({"event": event, "host": str(host)})


sys.addaudithook(watch)

import uvicorn

import render
from main import app


class Folder:
    def get_object(self, Bucket, Key):
        return {"Body": open(f"{folder}/inputs/{Key}", "rb")}


render._s3_client = Folder


def serve() -> int:
    with socket.create_server(("127.0.0.1", 0)) as probe:
        port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    while not server.started:
        time.sleep(0.05)
    return port


PORT = serve()
timings: list = []


def ask(operation: str, path: str, body: bytes, kind: str, keep=None) -> dict:
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", body, {"Content-Type": kind, "X-Internal-Service-Key": KEY})
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=300) as answer:
            data, status, headers = answer.read(), answer.status, dict(answer.headers)
    except urllib.error.HTTPError as error:
        data, status, headers = error.read(), error.code, dict(error.headers)
    timings.append({"operation": operation, "ms": round((time.perf_counter() - started) * 1000, 1)})
    if status == 200 and "json" not in headers.get("content-type", ""):
        return {"status": status, "headers": {name.lower(): value for name, value in headers.items() if name.lower().startswith("x-media")}, "bytes": len(data)}
    found = json.loads(data)
    return {"status": status, "body": keep(found) if keep and status == 200 else found}


def upload(operation: str, path: str, job: dict) -> dict:
    with open(f"{folder}/inputs/{job['file']}", "rb") as file:
        data = file.read()
    line = "benchmark-boundary-7731"
    kind = job.get("type", "application/pdf")
    name = "a.pdf" if kind == "application/pdf" else "a.img"
    parts = [f'--{line}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {kind}\r\n\r\n'.encode(), data]
    if job.get("password"):
        parts.append(f'\r\n--{line}\r\nContent-Disposition: form-data; name="password"\r\n\r\n{job["password"]}'.encode())
    return ask(operation, path, b"".join([*parts, f"\r\n--{line}--\r\n".encode()]), f"multipart/form-data; boundary={line}")


def stored(operation: str, path: str, job: dict, keep=None, **more) -> dict:
    return ask(operation, path, json.dumps({"storageKey": job["file"], **more}).encode(), "application/json", keep)


def without_picture(found: dict) -> dict:
    return {**found, "overview": len(found.get("overview") or "")}


def do(job: dict) -> dict:
    if job["op"] == "analyze":
        return upload("read a file", "/analyze", job)
    if job["op"] == "signatures":
        os.environ["SIGNATURE_TRUST_DIR"] = f"{folder}/trust/{job['trust']}"
        return upload("check signatures", "/pdf-signatures", job)
    if job["op"] == "fingerprint":
        return upload("fingerprint of a picture", "/picture-fingerprint", job)
    if job["op"] == "frame-fingerprint":
        return stored("fingerprint of a frame", "/media/fingerprint", job)
    answer = stored("read a recording", "/media/read", job)
    if job.get("frames"):
        answer["pictures"] = stored("compare frames", "/media/pictures", job, without_picture)
    answer["views"] = [stored("open a moment", "/media/view", job, watermarkText="benchmark", **view) for view in job.get("views", [])]
    return answer


# Which parts to read, and only some kinds of work where an older version knows no others.
parts, wanted = os.environ.get("BENCHMARK_PARTS", "files series").split(), os.environ.get("BENCHMARK_OPS", "").split()
answers: dict = {}
for path in sorted(glob.glob(f"{folder}/jobs-*.json")):
    with open(path, encoding="utf-8") as listed:
        for job in json.load(listed):
            if job.get("part", "files") in parts and (not wanted or job["op"] in wanted):
                answers[job["id"]] = do(job)

found_before = len(outbound)
# The counter itself is tried once at the end: a counter that sees nothing proves nothing.
try:
    socket.create_connection(("192.0.2.1", 9), timeout=0.2)
except OSError:
    pass
result = {"answers": answers, "timings": timings, "outbound": outbound[:found_before], "counterWorks": len(outbound) > found_before}
with open(f"{folder}/answers-{label}.json", "w", encoding="utf-8") as out:
    json.dump(result, out, ensure_ascii=False)
print(f"{label}: {len(answers)} files read, {found_before} attempts to leave")

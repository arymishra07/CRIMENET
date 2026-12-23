"""Reads the pages of an open set of police reports filled in by hand with the document service as it is. Run in the
service's image without a network (docs/implementation/M35.md); the folder is outside every repository, because the pages
name real people. Prints counts only.

    python read_pages.py <folder> <label> <part> [<part> ...]
        reads <folder>/split.json and /pages/<name>, writes <folder>/read/<label>/<id>.json
"""
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

sys.path.insert(0, "/app")
folder, label, *parts = sys.argv[1:]
target = f"{folder}/read/{label}"


def read(page: tuple) -> str:
    from fastapi import HTTPException

    from analyze_ops import analyze_image

    number, name = page
    path = f"{target}/{number}.json"
    if os.path.exists(path):
        return "there already"
    with open(f"/pages/{name}", "rb") as file:
        data = file.read()
    started = time.monotonic()
    try:
        answer = {"page": analyze_image(data)["pages"][0]}
    except HTTPException as error:
        answer = {"error": error.status_code}
    answer["seconds"] = round(time.monotonic() - started, 2)
    with open(path + ".part", "w", encoding="utf-8") as out:
        json.dump(answer, out, ensure_ascii=False)
    os.replace(path + ".part", path)
    return "refused" if "error" in answer else answer["page"]["notCompared"]


if __name__ == "__main__":
    with open(f"{folder}/split.json", encoding="utf-8") as file:
        split = json.load(file)
    with open("/labels.json", encoding="utf-8") as file:
        names = {row["image_id"]: row["image_name"] for row in json.load(file)}
    os.makedirs(target, exist_ok=True)
    outcomes: dict = {}
    with ProcessPoolExecutor(int(os.environ.get("READ_WORKERS", "4"))) as pool:
        for outcome in pool.map(read, [(i, names[i]) for part in parts for i in split[part]]):
            outcomes[outcome] = outcomes.get(outcome, 0) + 1
    print(label, *parts, outcomes)

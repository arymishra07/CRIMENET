"""Finds where the four fields stand on a page of the open set, with a small open detector trained on the true places.
A measurement only, in the same environment as handwriting.py. See docs/implementation/M35.md.

    python find_places.py train <folder> <pages> <labels.json> <new weights file>
    python find_places.py find  <folder> <pages> <labels.json> <weights file> <label> <part> [<part> ...]

Writes <folder>/places/<label>.json: for each page the best place of each field with its score. Prints counts only.
"""
import json
import os
import random
import sys
import time

import torch
from PIL import Image
from torchvision.models.detection import FasterRCNN_MobileNet_V3_Large_FPN_Weights, fasterrcnn_mobilenet_v3_large_fpn
from torchvision.models.detection.faster_rcnn import FastRCNNPredictor
from torchvision.ops import box_iou
from torchvision.transforms.functional import adjust_brightness, adjust_contrast, pil_to_tensor

from handwriting import FIELDS, SEED, boxes_of, load

ROUNDS, BATCH = 14, 4


def network(pretrained: bool):
    model = fasterrcnn_mobilenet_v3_large_fpn(weights=FasterRCNN_MobileNet_V3_Large_FPN_Weights.DEFAULT if pretrained else None, weights_backbone=None,
                                              min_size=1024, max_size=1640)
    model.roi_heads.box_predictor = FastRCNNPredictor(model.roi_heads.box_predictor.cls_score.in_features, len(FIELDS) + 1)
    return model.cuda()


def picture(pages: str, name: str) -> torch.Tensor:
    with Image.open(os.path.join(pages, name)) as page:
        return pil_to_tensor(page.convert("RGB")).float() / 255


def pages_of(labels: list, ids: list) -> dict:
    pages: dict = {}
    for one in boxes_of(labels, ids):
        pages.setdefault(one["id"], {"name": one["name"], "boxes": []})["boxes"].append(one)
    return pages


def moved(image: torch.Tensor, boxes: torch.Tensor):
    """A scan never lies quite the same: moved, and made lighter or darker."""
    right, down = random.randint(-30, 30), random.randint(-50, 50)
    image = torch.roll(image, (down, right), (1, 2))
    boxes = boxes + torch.tensor([right, down, right, down], dtype=torch.float32)
    limits = torch.tensor([image.shape[2], image.shape[1]] * 2)
    boxes = torch.minimum(boxes.clamp(min=0), limits)
    return adjust_contrast(adjust_brightness(image, random.uniform(0.8, 1.2)), random.uniform(0.8, 1.2)), boxes


def best_places(model, pages: str, names: dict) -> dict:
    model.eval()
    found = {}
    with torch.inference_mode():
        for number, name in names.items():
            said = model([picture(pages, name).cuda()])[0]
            best = {}
            for box, kind, score in zip(said["boxes"].tolist(), said["labels"].tolist(), said["scores"].tolist()):
                field = FIELDS[kind - 1]
                if score >= 0.05 and score > best.get(field, {"score": 0})["score"]:
                    best[field] = {"field": field, "box": [round(v, 1) for v in box], "score": round(score, 4)}
            found[str(number)] = list(best.values())
    return found


def judged(found: dict, true: dict) -> dict:
    """How many of the fields that a page has were found in a place that overlaps a true one by half."""
    count = {field: [0, 0] for field in FIELDS}
    for number, page in true.items():
        for field in FIELDS:
            boxes = [one["box"] for one in page["boxes"] if one["field"] == field]
            if not boxes:
                continue
            place = next((p for p in found[str(number)] if p["field"] == field), None)
            count[field][0] += bool(place and box_iou(torch.tensor([place["box"]]), torch.tensor(boxes)).max() >= 0.5)
            count[field][1] += 1
    return {field: f"{good}/{all_}" for field, (good, all_) in count.items()}


def train(folder: str, pages: str, labels: list, target: str) -> None:
    random.seed(SEED)
    torch.manual_seed(SEED)
    split = load(f"{folder}/split.json")
    learn, check = pages_of(labels, split["train"]), pages_of(labels, split["validation"])
    model = network(True)
    steps = ROUNDS * (len(learn) // BATCH)
    optimizer = torch.optim.SGD([p for p in model.parameters() if p.requires_grad], lr=0.01, momentum=0.9, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, 0.01, total_steps=steps, pct_start=0.1)
    started, best = time.monotonic(), -1
    for number in range(ROUNDS):
        model.train()
        order, total = random.sample(list(learn.values()), len(learn)), 0.0
        for at in range(0, len(order) - BATCH + 1, BATCH):
            images, targets = [], []
            for page in order[at:at + BATCH]:
                image, boxes = moved(picture(pages, page["name"]), torch.tensor([one["box"] for one in page["boxes"]], dtype=torch.float32))
                kinds = torch.tensor([FIELDS.index(one["field"]) + 1 for one in page["boxes"]])
                whole = (boxes[:, 2] - boxes[:, 0] > 4) & (boxes[:, 3] - boxes[:, 1] > 4)
                images.append(image.cuda())
                targets.append({"boxes": boxes[whole].cuda(), "labels": kinds[whole].cuda()})
            loss = sum(model(images, targets).values())
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            optimizer.step()
            schedule.step()
            total += loss.item()
        found = judged(best_places(model, pages, {i: page["name"] for i, page in check.items()}), check)
        print(f"round {number + 1}: loss {total / (len(order) // BATCH):.3f}, validation {found}, {time.monotonic() - started:.0f} s", flush=True)
        good = sum(int(value.split("/")[0]) for value in found.values())
        if good >= best:
            best = good
            torch.save(model.state_dict(), target)


def find(folder: str, pages: str, labels: list, weights: str, label: str, parts: list) -> None:
    split = load(f"{folder}/split.json")
    true = pages_of(labels, [number for part in parts for number in split[part]])
    model = network(False)
    model.load_state_dict(torch.load(weights, weights_only=True))
    found = best_places(model, pages, {i: page["name"] for i, page in true.items()})
    os.makedirs(f"{folder}/places", exist_ok=True)
    with open(f"{folder}/places/{label}.json", "w", encoding="utf-8") as out:
        json.dump(found, out)
    print(label, judged(found, true))


if __name__ == "__main__":
    command, base, page_folder, label_file, file, *rest = sys.argv[1:]
    rows = load(label_file)
    train(base, page_folder, rows, file) if command == "train" else find(base, page_folder, rows, file, rest[0], rest[1:])

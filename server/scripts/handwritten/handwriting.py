"""Measures an open handwriting model (TrOCR) on fields cut out of an open set of police reports. A measurement only:
nothing of it runs in the application. See docs/implementation/M35.md.

    python handwriting.py train <folder> <pages> <labels.json> <model> <new model folder> [--without STATION[,STATION]]
    python handwriting.py read  <folder> <pages> <labels.json> <model> <label> <part> [<part> ...] [--places FILE]

Runs in its own Python environment with torch and transformers, not in the document service. Pages, weights and answers
stay in <folder>, outside every repository. Prints counts and losses only: the pages name real people.
"""
import argparse
import json
import math
import os
import random
import time
from functools import lru_cache

os.environ.setdefault("HF_HUB_OFFLINE", "1")
# No compiled code is fetched for the model: it runs with what the library brings.
os.environ.setdefault("USE_HUB_KERNELS", "0")

import torch
from PIL import Image
from transformers import TrOCRProcessor, VisionEncoderDecoderModel

torch.set_num_threads(2)
FIELDS = ["policeStation", "year", "actsAndSections", "informant"]
LONGEST = 64
SEED = 20261223


def load(path: str):
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def boxes_of(labels: list, ids: list) -> list:
    wanted = set(ids)
    return [{"id": row["image_id"], "name": row["image_name"], "field": FIELDS[row["category_id"]], "box": row["bbox"],
             "text": " ".join(row["text"].split())} for row in labels if row["image_id"] in wanted]


@lru_cache(maxsize=None)
def around(path: str, box: tuple) -> tuple:
    """The field with more paper around it than any cut needs, and where that piece begins. Only pieces are kept in memory."""
    room = 0.6 * max(1.0, box[3] - box[1])
    with Image.open(path) as page:
        left, top = max(0, math.floor(box[0] - room)), max(0, math.floor(box[1] - room))
        piece = page.convert("L").crop((left, top, min(page.width, math.ceil(box[2] + room)), min(page.height, math.ceil(box[3] + room))))
    return piece, left, top


def cut(pages: str, one: dict, shift=(0.0, 0.0, 0.0, 0.0)) -> Image.Image:
    """The field with a little paper around it. `shift` moves the edges, as a share of the height."""
    piece, left, top = around(os.path.join(pages, one["name"]), tuple(one["box"]))
    x0, y0, x1, y1 = one["box"]
    high = max(1.0, y1 - y0)
    x0, y0 = max(0, round(x0 - high * (0.15 + shift[0]) - left)), max(0, round(y0 - high * (0.1 + shift[1]) - top))
    x1, y1 = min(piece.width, round(x1 + high * (0.15 + shift[2]) - left)), min(piece.height, round(y1 + high * (0.1 + shift[3]) - top))
    return piece.crop((x0, y0, max(x0 + 4, x1), max(y0 + 4, y1))).convert("RGB")


def read_all(model, processor, pages: str, items: list, size: int = 32) -> list:
    """(text, how sure) for each item. How sure: the mean probability of the letters it chose."""
    model.eval()
    answers = []
    with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16):
        for at in range(0, len(items), size):
            pixels = processor(images=[cut(pages, one) for one in items[at:at + size]], return_tensors="pt").pixel_values.cuda()
            said = model.generate(pixels, max_new_tokens=LONGEST, num_beams=1, do_sample=False, output_logits=True, return_dict_in_generate=True)
            texts = processor.batch_decode(said.sequences, skip_special_tokens=True)
            chosen = said.sequences[:, -len(said.logits):]
            sure = torch.stack([step.float().log_softmax(-1) for step in said.logits], 1).gather(2, chosen.unsqueeze(2)).squeeze(2)
            counts = chosen != processor.tokenizer.pad_token_id
            sure = (sure * counts).sum(1) / counts.sum(1).clamp(min=1)
            answers += [(" ".join(text.split()), round(math.exp(value), 4)) for text, value in zip(texts, sure.tolist())]
    return answers


def exact(answers: list, items: list) -> dict:
    """Letter for letter the same, without regard to capitals and spaces at the ends."""
    right = {field: [0, 0] for field in FIELDS}
    for (text, _), one in zip(answers, items):
        right[one["field"]][0] += text.lower() == one["text"].lower()
        right[one["field"]][1] += 1
    return {field: f"{good}/{all_}" for field, (good, all_) in right.items()}


def opened(where: str):
    # Straight onto the card, so that the weights are not held a second time in main memory.
    model = VisionEncoderDecoderModel.from_pretrained(where, device_map={"": 0}, dtype=torch.float32)
    model.config.decoder_start_token_id = model.generation_config.decoder_start_token_id
    processor = TrOCRProcessor.from_pretrained(where)
    model.config.pad_token_id = processor.tokenizer.pad_token_id
    return model, processor


def train(args) -> None:
    random.seed(SEED)
    torch.manual_seed(SEED)
    split, labels = load(f"{args.folder}/split.json"), load(args.labels)
    left_out = [name for name in (args.without or "").split(",") if name]
    learn = [one for one in boxes_of(labels, split["train"]) if not one["name"].startswith(tuple(left_out) or ("\0",))]
    check = boxes_of(labels, split["validation"])
    model, processor = opened(args.model)
    # So that it fits a card of 8 GB: the word list and the first four of twelve layers of the picture part stay as they are.
    for fixed in (model.encoder.embeddings, *model.encoder.layers[:4], model.decoder.get_input_embeddings()):
        fixed.requires_grad_(False)
    groups = [{"params": [p for p in part.parameters() if p.requires_grad], "lr": rate} for part, rate in ((model.encoder, args.rate / 2), (model.decoder, args.rate))]
    steps = args.epochs * math.ceil(len(learn) / args.batch)
    # In one step, without a second copy of all numbers; and pieces that are kept for later are given back before the card is full.
    optimizer = torch.optim.AdamW(groups, weight_decay=0.01, fused=True)
    torch.cuda.set_per_process_memory_fraction(0.88)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, [group["lr"] for group in groups], total_steps=steps, pct_start=0.1)
    print(f"{len(learn)} fields to learn from, {len(check)} to check with, {steps} steps", flush=True)
    best, started = -1, time.monotonic()
    for epoch in range(args.epochs):
        model.train()
        random.shuffle(learn)
        total = 0.0
        for at in range(0, len(learn), args.batch):
            batch = learn[at:at + args.batch]
            pictures = [cut(args.pages, one, [random.uniform(-0.12, 0.3) for _ in range(4)]) for one in batch]
            pixels = processor(images=pictures, return_tensors="pt").pixel_values.cuda()
            pixels = pixels * random.uniform(0.8, 1.2) + random.uniform(-0.15, 0.15)
            targets = processor.tokenizer([one["text"] for one in batch], padding=True, pad_to_multiple_of=16, truncation=True, max_length=LONGEST, return_tensors="pt").input_ids
            targets[targets == processor.tokenizer.pad_token_id] = -100
            with torch.autocast("cuda", dtype=torch.bfloat16):
                loss = model(pixel_values=pixels, labels=targets.cuda()).loss
            loss.backward()
            torch.nn.utils.clip_grad_norm_([p for group in groups for p in group["params"]], 1.0)
            optimizer.step()
            schedule.step()
            optimizer.zero_grad(set_to_none=True)
            total += loss.item() * len(batch)
            if at == 100 * args.batch:
                print(f"100 steps in {time.monotonic() - started:.0f} s, {torch.cuda.max_memory_reserved() / 1e9:.1f} GB", flush=True)
        found = exact(read_all(model, processor, args.pages, check), check)
        good = sum(int(value.split("/")[0]) for value in found.values())
        print(f"round {epoch + 1}: loss {total / len(learn):.3f}, validation {found}, {time.monotonic() - started:.0f} s, {torch.cuda.max_memory_allocated() / 1e9:.1f} GB", flush=True)
        if good > best:
            best = good
            model.save_pretrained(args.target)
            processor.save_pretrained(args.target)


def read(args) -> None:
    split, labels = load(f"{args.folder}/split.json"), load(args.labels)
    ids = [number for part in args.parts for number in split[part]]
    if args.places:
        places = load(args.places)
        names = {row["image_id"]: row["image_name"] for row in labels}
        items = [{"id": number, "name": names[number], **place} for number in ids for place in places.get(str(number), [])]
    else:
        items = boxes_of(labels, ids)
    model, processor = opened(args.model)
    started = time.monotonic()
    answers = read_all(model, processor, args.pages, items)
    kept = [{"id": one["id"], "field": one["field"], "text": text, "sure": sure, "box": one["box"], **({"found": one["score"]} if "score" in one else {})}
            for (text, sure), one in zip(answers, items)]
    os.makedirs(f"{args.folder}/handwriting", exist_ok=True)
    with open(f"{args.folder}/handwriting/{args.label}.json", "w", encoding="utf-8") as out:
        json.dump(kept, out, ensure_ascii=False)
    print(f"{args.label}: {len(kept)} fields on {len(ids)} pages in {time.monotonic() - started:.0f} s", *([] if args.places else [exact(answers, items)]))


def main() -> None:
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    learning = commands.add_parser("train")
    for name in ("folder", "pages", "labels", "model", "target"):
        learning.add_argument(name)
    learning.add_argument("--without", help="stations whose pages are not learned from, by the start of the file name")
    learning.add_argument("--epochs", type=int, default=8)
    learning.add_argument("--batch", type=int, default=4)
    learning.add_argument("--rate", type=float, default=4e-5)
    reading = commands.add_parser("read")
    for name in ("folder", "pages", "labels", "model", "label"):
        reading.add_argument(name)
    reading.add_argument("parts", nargs="+")
    reading.add_argument("--places", help="places found by find_places.py, in place of the true ones")
    args = parser.parse_args()
    {"train": train, "read": read}[args.command](args)


if __name__ == "__main__":
    main()

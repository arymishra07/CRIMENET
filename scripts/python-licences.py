"""Prints name, version and licence of every installed Python package as JSON. Used by scripts/check-licences.ts."""
import json
from importlib.metadata import distributions


def licence(meta):
    short = meta.get("License-Expression")
    if short:
        return short
    named = [c.split(" :: ")[-1] for c in meta.get_all("Classifier") or [] if c.startswith("License ::")]
    # Some packages put the whole text into this field.
    return " AND ".join(named) or (meta.get("License") or "").strip().split("\n")[0][:80]


print(json.dumps([{"name": d.metadata["Name"], "version": d.version, "licence": licence(d.metadata)} for d in distributions()]))

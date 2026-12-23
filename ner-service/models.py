import re
from typing import List, Dict, Any
from transformers import AutoTokenizer, AutoModelForTokenClassification, pipeline
from gliner import GLiNER
import torch

try:
    indic_tokenizer = AutoTokenizer.from_pretrained("ai4bharat/IndicNER")
    indic_model = AutoModelForTokenClassification.from_pretrained("ai4bharat/IndicNER")
    indic_ner_pipeline = pipeline("ner", model=indic_model, tokenizer=indic_tokenizer, aggregation_strategy="simple")
except Exception as e:
    print(f"Warning: Failed to load IndicNER model: {e}")
    indic_ner_pipeline = None

try:
    gliner_model = GLiNER.from_pretrained("urchade/gliner_multi-v2.1")
except Exception as e:
    print(f"Warning: Failed to load GLiNER model: {e}")
    gliner_model = None

INDIC_LANGS = {"hi", "gu", "mr", "as", "bn", "kn", "ml", "or", "pa", "ta", "te"}

GLINER_LABELS = [
    "person", "accused", "complainant", "victim", "witness", 
    "location", "organization", "weapon", "vehicle", "phone", "date", "amount"
]

INDIC_LETTERS = re.compile(r"[\u0900-\u0d7f]")
WINDOW, OVERLAP = 250, 50
# GLiNER counts words and signs like this and drops all after the first 384 without an error.
MODEL_WORD = re.compile(r"\w+(?:[-_]\w+)*|\S")
MODEL_WORDS = 384

def windows(text: str) -> List[tuple]:
    """(offset, part). GLiNER misses nearly every name in a long Hindi text and finds them in short parts."""
    letters = sum(c.isalpha() for c in text)
    is_indic = len(INDIC_LETTERS.findall(text)) >= 0.3 * letters
    if len(text) <= WINDOW or (not is_indic and len(MODEL_WORD.findall(text)) <= MODEL_WORDS):
        return [(0, text)]
    parts, start = [], 0
    while start < len(text):
        end = min(start + WINDOW, len(text))
        if end < len(text):
            end = max(text.rfind(c, start + WINDOW // 2, end) for c in " \n") + 1 or end
        parts.append((start, text[start:end]))
        if end == len(text):
            break
        # Start at a word, a little before the last cut, so a name on the cut is whole in one part.
        back = max(text.find(c, end - OVERLAP, end) for c in " \n") + 1
        start = back if back > start else end
    return parts

def gliner_entities(text: str) -> List[Dict[str, Any]]:
    parts = windows(text)
    found = gliner_model.inference([part for _, part in parts], GLINER_LABELS)
    return [
        {**ent, "start": ent["start"] + offset, "end": ent["end"] + offset}
        for (offset, _), ents in zip(parts, found) for ent in ents
    ]

def extract_models(text: str, lang: str) -> List[Dict[str, Any]]:
    entities = []
    
    # Run GLiNER
    if gliner_model:
        try:
            gliner_ents = gliner_entities(text)
            for ent in gliner_ents:
                entities.append({
                    "start": ent["start"],
                    "end": ent["end"],
                    "text": ent["text"],
                    "label": ent["label"],
                    "normalized": ent["text"],
                    "confidence": ent.get("score", 0.8),
                    "source": "gliner"
                })
        except Exception as e:
            print(f"GLiNER prediction failed: {type(e).__name__}")

    # Run IndicNER if applicable
    if lang in INDIC_LANGS and indic_ner_pipeline:
        try:
            indic_results = indic_ner_pipeline(text)
            for res in indic_results:
                label = res.get("entity_group", res.get("entity", ""))
                ent_text = res.get("word", "").strip()
                score = float(res.get("score", 0.8))
                start = res.get("start", text.find(ent_text))
                end = res.get("end", start + len(ent_text))
                
                normalized_label = None
                if label in ["PER", "B-PER", "I-PER"]: normalized_label = "person"
                elif label in ["LOC", "B-LOC", "I-LOC"]: normalized_label = "location"
                elif label in ["ORG", "B-ORG", "I-ORG"]: normalized_label = "organization"
                
                if normalized_label and ent_text:
                    entities.append({
                        "start": start,
                        "end": end,
                        "text": ent_text,
                        "label": normalized_label,
                        "normalized": ent_text,
                        "confidence": score,
                        "source": "indicner"
                    })
        except Exception as e:
            print(f"IndicNER prediction failed: {type(e).__name__}")
            
    return entities

def corrects(rule: Dict[str, Any], model: Dict[str, Any]) -> bool:
    """True when a rule read the same thing as the model and also worked out what it should say."""
    return (
        rule.get('source') == 'rule' and model.get('source') != 'rule'
        and rule['label'] == model['label']
        and rule['start'] <= model['start'] and rule['end'] >= model['end']
        and rule.get('normalized') not in (None, rule['text'])
    )

def merge_spans(entities: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    # Sort by confidence (descending), then length (descending), then start index
    sorted_entities = sorted(entities, key=lambda x: (-x.get('confidence', 0.0), -(x['end'] - x['start']), x['start']))
    merged = []
    
    for ent in sorted_entities:
        overlap = False
        for i, m in enumerate(merged):
            if max(ent['start'], m['start']) < min(ent['end'], m['end']):
                overlap = True
                # The model is surer of the kind of thing it saw, but only the rule knows the corrected form.
                if corrects(ent, m):
                    merged[i] = ent
                break
        if not overlap:
            merged.append(ent)
            
    return merged

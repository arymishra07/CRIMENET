from fastapi import FastAPI, Depends, HTTPException, Header, status
from pydantic import BaseModel
import os
from typing import List, Dict, Any, Optional
import langdetect
from langdetect.lang_detect_exception import LangDetectException
import hmac

from identifiers import redact_entities
from rules import extract_rules
from models import extract_models, merge_spans

if not os.environ.get("INTERNAL_SERVICE_KEY"):
    # No built-in fallback: a guessable key would open the service to anyone on the network.
    raise RuntimeError("INTERNAL_SERVICE_KEY environment variable is required")

app = FastAPI()

# One request holds one chunk of a document, far shorter than this. The models run on the CPU,
# so their time grows with the text and a huge body would hold the service for everyone else.
MAX_TEXT_LENGTH = 50_000

def require_bounded(text: str) -> None:
    if len(text) > MAX_TEXT_LENGTH:
        # The text is not repeated in the reply.
        raise HTTPException(status_code=422, detail=f"text is longer than {MAX_TEXT_LENGTH} characters")

class ExtractRequest(BaseModel):
    text: str
    # A printed form's own labels ("complainant", "accused") look like people to the models.
    rules_only: bool = False

class Entity(BaseModel):
    start: int
    end: int
    text: str
    label: str
    normalized: str
    confidence: float
    source: str

class Relation(BaseModel):
    subject: str
    predicate: str
    object: str
    evidenceSpan: Optional[str] = None
    confidence: Optional[float] = None

class ExtractResponse(BaseModel):
    entities: List[Entity]
    relations: List[Relation]

def service_keys() -> list:
    """The present key and, while it is being changed, the one before."""
    keys = (os.environ.get("INTERNAL_SERVICE_KEY"), os.environ.get("INTERNAL_SERVICE_KEY_PREVIOUS"))
    return [key.encode() for key in keys if key]


def is_service_key(sent: Optional[str]) -> bool:
    # The list is built first: every key is compared, so the time does not tell which one was right.
    return sent is not None and any([hmac.compare_digest(sent.encode(), key) for key in service_keys()])

async def verify_internal_key(x_internal_service_key: Optional[str] = Header(None)):
    if not is_service_key(x_internal_service_key):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid internal service key")
    return x_internal_service_key

@app.post("/extract", response_model=ExtractResponse)
def extract_entities(req: ExtractRequest, key: str = Depends(verify_internal_key)):
    text = req.text
    require_bounded(text)
    
    try:
        lang = langdetect.detect(text)
    except LangDetectException:
        lang = "unknown"
        
    rule_results = extract_rules(text)
    rule_entities = rule_results["entities"]
    relations = rule_results["relations"]
    
    model_entities = [] if req.rules_only else extract_models(text, lang)
    
    all_entities = rule_entities + model_entities
    merged_entities = redact_entities(merge_spans(all_entities))
    
    return ExtractResponse(entities=merged_entities, relations=relations)


class TransliterateRequest(BaseModel):
    text: str

@app.post("/transliterate")
def transliterate(req: TransliterateRequest, key: str = Depends(verify_internal_key)):
    import re
    from indic_transliteration import sanscript
    from indic_transliteration.sanscript import transliterate as indic_transliterate
    
    text = req.text
    require_bounded(text)
    if re.search(r"[ऀ-ॿ]", text):
        transliterated = indic_transliterate(text, sanscript.DEVANAGARI, sanscript.ITRANS)
        return {"text": transliterated.lower()}
    
    return {"text": text.lower()}

@app.get("/healthz")
def healthz():
    return {"status": "ok"}

@app.get("/readyz")
def readyz():
    return {"status": "ok"}

"""models.py goes on with its rules when a model does not load, so the other tests do not notice a library that no longer
fits. This one loads and runs a tiny GLiNER made here: invented words, random weights, so what it finds means nothing."""
import json

import sentencepiece
import torch
from gliner import GLiNER, GLiNERConfig
from transformers import DebertaV2Config

import models

WORDS = "Ravi Ramesh drove a white car from Pune to Nashik with cash रवि कुमार ने पुणे में गाड़ी चलाई".split()


def tiny_gliner(folder):
    """Stored like the real one: old weight format, and the tokenizer has to be made from spm.model."""
    base, made = folder / "base", folder / "made"
    base.mkdir()
    sentencepiece.SentencePieceTrainer.train(
        sentence_iterator=iter([" ".join(WORDS[i % 9:] + WORDS) for i in range(200)]), model_prefix=str(base / "spm"),
        vocab_size=200, hard_vocab_limit=False, pad_id=0, bos_id=1, eos_id=2, unk_id=3, minloglevel=2,
        pad_piece="[PAD]", bos_piece="[CLS]", eos_piece="[SEP]", unk_piece="[UNK]")
    pieces = sentencepiece.SentencePieceProcessor(model_file=str(base / "spm.model")).get_piece_size()
    DebertaV2Config(vocab_size=pieces + 1, hidden_size=48, num_hidden_layers=2, num_attention_heads=4, intermediate_size=96,
                    relative_attention=True, position_buckets=32, norm_rel_ebd="layer_norm", share_att_key=True,
                    pos_att_type=["p2c", "c2p"], type_vocab_size=0, position_biased_input=False).save_pretrained(base)
    (base / "tokenizer_config.json").write_text("{}")
    torch.manual_seed(1)
    # The bias lifts the scores over the threshold, so that there is something to find.
    config = GLiNERConfig(model_name=str(base), hidden_size=48, max_width=12, span_mode="markerV0", subtoken_pooling="first", logit_bias=9.0)
    model = GLiNER.from_config(config, backbone_from_pretrained=False)
    model.save_pretrained(str(made))
    for file in made.glob("tokenizer*"):
        file.unlink()
    stored = json.loads((made / "gliner_config.json").read_text())
    (made / "gliner_config.json").write_text(json.dumps({**stored, "class_token_index": -1, "vocab_size": -1}))
    return made


def test_a_gliner_model_loads_and_reads_with_these_versions(tmp_path, monkeypatch):
    monkeypatch.setattr(models, "gliner_model", GLiNER.from_pretrained(str(tiny_gliner(tmp_path))))
    text = "Ravi Ramesh drove a white car from Pune to Nashik. " + "रवि कुमार ने पुणे में गाड़ी चलाई " * 9
    found = models.gliner_entities(text)
    assert found and all(text[one["start"]:one["end"]] == one["text"] for one in found)

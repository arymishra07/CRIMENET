from transformers import AutoTokenizer, AutoModelForTokenClassification
from gliner import GLiNER

print("Downloading GLiNER model...")
GLiNER.from_pretrained("urchade/gliner_multi-v2.1")
print("GLiNER downloaded.")

print("Downloading IndicNER model...")
AutoTokenizer.from_pretrained("ai4bharat/IndicNER")
AutoModelForTokenClassification.from_pretrained("ai4bharat/IndicNER")
print("IndicNER downloaded.")

"""Signs PDFs with a test issuer that exists for this run only. Runs in the document service's container.

In: {"papers": {name: base64 PDF}}. Out: the same with signed files, and "issuer", the public certificate as text."""
import base64
import json
import sys

sys.path.insert(0, "/app")

from signature_fixtures import Issuer, sign, signer_of

issuer = Issuer()
signer = signer_of(*issuer.issue(name="TEST SUPPLIER SIGNER - NOT REAL"), issuer.cert)
papers = json.load(sys.stdin)["papers"]
signed = {name: base64.b64encode(sign(base64.b64decode(data), signer)).decode() for name, data in papers.items()}
json.dump({"papers": signed, "issuer": issuer.pem().decode()}, sys.stdout)

# Ethics, Privacy, and Governance

CrimeNet is designed as a secure, privacy-first intelligence platform.

## Synthetic Facial Data
For all demonstration and synthetic dataset generation purposes, we STRICTLY use **AI-generated synthetic faces** (e.g., generated via Stable Diffusion or sourced from "This Person Does Not Exist"). 

**NO REAL INDIVIDUAL'S LIKENESS IS USED.**
This ensures that the entity resolution and face-matching algorithms can be reliably tested without inadvertently scraping, storing, or processing the biometric data of real, unwitting individuals. 

## Where case text is processed
Reading a file happens on CrimeNet's own servers and nowhere else: text and tables from PDFs, OCR (Tesseract), names and places (GLiNER and IndicNER), numbers and dates (rules), and faces. These are trained models used as they are. They do not learn from case files, and no case file is used to train one.

Two things can send case text to another company, and both are optional:

| Part | What is sent | When |
|---|---|---|
| Case assistant (`LLM_*`) | The question, and the parts of the case needed to answer it | Only when an officer asks a question, and nightly to shorten long conversations |
| Search by meaning (`EMBEDDING_*`, `PINECONE_*`, `RERANKER_*`) | Text of the case, or numbers worked out from it | When a file is indexed or searched, if a provider is set |

`EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS` sets the most sensitive kind of case whose text may go out. The default is `NONE`: no case data goes out at all. With `ROUTINE`, a case marked sensitive or restricted is refused. A model inside your own network may read every case once its host is listed in `IN_BOUNDARY_HOSTS`; a private address alone is not enough. `docs/DEPLOYMENT-TOPOLOGIES.md` says what the network itself must do.

## People who are not relevant to a case
Names of bystanders found in a file are stored as they were read. `redactNonRelevantPii` exists but nothing calls it yet (R-0021 in `docs/fix/TRACEABILITY.md`).

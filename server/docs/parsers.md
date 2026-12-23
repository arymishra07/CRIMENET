# Document Analysis Service & Parsers

CrimeNet uses a unified `document-analysis-service` (Python/FastAPI) to handle OCR, layout extraction, table extraction, and file format conversions (e.g. DOCX/SVG -> PDF/PNG).

## Node.js Parsers
Node.js parsers (`server/src/parsers/`) serve as orchestrators. They receive files, send them to the `document-analysis-service` via `/analyze`, and process the result into `ParsedChunk`s. 

During ingestion:
- Parsers anchor the original file via Ledger v2.
- Parsers receive text and tables from the analysis service and persist them as `EvidenceArtifact` objects (e.g., `OCR_TEXT`, `TABLE_JSON`) in PostgreSQL and object storage.
- The `EvidenceArtifact` hashes are anchored on the ledger for tamper-evidence.
- The `EvidenceFile.processingStatus` is flagged as `NEEDS_REVIEW` if the extraction confidence is low.
- LangChain text splitters chunk the text content, keeping exact character offset metadata (`startOffset`, `endOffset`) for citation highlighting in UI.

## document-analysis-service
Replaces all local Tesseract.js and OpenAI Vision logic.
Runs offline in a hardened Docker container, using Tesseract (English, Hindi, Gujarati, Marathi), `pdfplumber` and
`qpdf`. LibreOffice is not in the image, so `/convert` answers 503.
Endpoints:
- `POST /analyze`: Multilingual OCR and document structuring. Handles password-protected PDFs via `qpdf`.
- `POST /enhance-image`: Safe image enhancement using classical computer vision operations (OpenCV).
- `POST /convert`: Converts MS Office files to PDF, sanitizes SVG with `defusedxml` and rasterizes them using `cairosvg`.


## FIR Document Parsing
Before the document is chunked, the `extractStructuredFields` utility parses the entire narrative text for statutory FIR numbering and key fields (e.g. `1. District`, `4. FIR No.`, `Occurrence of offence`, `Accused Particulars`). 
This parses English, Hindi, Marathi, and Gujarati variants of the forms.
The extracted fields track explicit character offsets (`startOffset`, `endOffset`) matching the exact positions in the raw text. 
These mappings are carried directly into the `metadata` of the chunk which encompasses those offsets, and later persisted to `CaseNarrativeEmbedding`.

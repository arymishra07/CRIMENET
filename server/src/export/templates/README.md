# Export Templates

This directory contains templates for the BSA s.63 electronic evidence certificates and other legal forms.

**IMPORTANT FOR DEPLOYMENT:**
The `.template.txt` files shipped in the repository only contain placeholders.
Under the Bharatiya Sakshya Adhiniyam 2023 Section 63(4), the certificate wording MUST match the statutory Schedule exactly.
Do NOT invent or paraphrase the wording. Legal counsel MUST provide the exact text to fill these templates before production use.

## Available Variables
- `[EXPORTER_NAME]` - Name of the officer generating the export
- `[EXPORTER_DESIGNATION]` - Designation of the officer
- `[CASE_ID]` - System ID of the case
- `[FIR_NO]` - FIR Number
- `[FIR_YEAR]` - FIR Year
- `[POLICE_STATION]` - Name of the police station
- `[TIMESTAMP_IST]` - Export generation time in IST
- `[MANIFEST_HASH]` - SHA-256 hash of the generated manifest.json
- `[SIGNATURE_BLANK]` - Blank line for manual physical signature

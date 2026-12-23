"""
Test help: an invented report on the police form, two pages. The text layer nobody sees gives another FIR
number and another sum than the picture. The second page is a scan under a printed header.
Run in the service's image, this prints what the service reads from it: server/test/fixtures/fir-readings.json.
"""
import json
import sys

from made_pdf import made_pdf

FORM = """N.C.R.B (एन.सी.आर.बी)
FIRST INFORMATION REPORT
(Under Section 173 B.N.S.S)
1. District/Unit (जिला/इकाई): काल्पनिकनगर P.S. (थाना): नमूनापुर Year (वर्ष): 2025
FIR No. (प्र.सू.रि. सं.): 0042 Date and Time of FIR (प्र.सू.रि. की दिनांक और समय): 05/02/2025 18:30
2. S.No. Acts (अधिनियम) Sections (धारा(एँ))
1 भारतीय न्याय संहिता (बी एन एस), 2023 303(2)
3. (a) Occurrence of offence (अपराध की घटना):
Date from (दिनांक से): 04/02/2025 Date To (दिनांक तक): 05/02/2025
Time From (समय से): 21:00 Time To (समय तक): 06:00
(b) Information received at P.S. (थाना जहां सूचना प्राप्त हुई): Date (दिनांक): 05/02/2025 Time (समय): 18:10
(c) General Diary Reference (रोजनामचा संदर्भ): Entry No. (प्रविष्टि सं.): 028
5. Place of Occurrence (घटनास्थल):
(b) Address (पता): बस अड्डे के पास
(c) In case, outside the limit of this Police Station, then Name of P.S.
6. Complainant / Informant (शिकायतकर्ता / सूचनाकर्ता):
(a) Name (नाम): आशा देवी
(b) Father's Name (पिता का नाम): रामदीन
(j) Phone number (दूरभाष सं.): Mobile (मोबाइल सं.): 91-9876501234
7. Details of known / suspected / unknown accused with full particulars""".splitlines()

ACCOUNT = """12. First Information contents (प्रथम सूचना तथ्य):
सेवा में, थाना प्रभारी, निवेदन है कि मेरे बैग में Rs. 40,000 रखे थे
और बैग कल रात चोरी हो गया। मेरा खाता 00912345678012 है।
13. Action taken: Since the above information reveals commission of offence
14. Signature of the complainant""".splitlines()


def lines(texts):
    return [(40, 50 + 24 * row, text) for row, text in enumerate(texts)]


def made_fir() -> bytes:
    said = lines([line.replace(": 0042", ": 0043") for line in FORM])
    header = [(40, 26, "Invented state police, printed by the computer of the station, sheet 2")]
    return made_pdf({"picture": lines(FORM), "layer": said}, {"printed": header, "picture": lines(ACCOUNT)})


if __name__ == "__main__":
    from analyze_ops import analyze_pdf

    json.dump(analyze_pdf(made_fir(), None), sys.stdout, ensure_ascii=False)

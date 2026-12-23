/**
 * Whether a paper calls itself a complaint: a line of its own at the top, or the subject of a letter. Most complaints
 * are typed as a letter and carry nothing of the printed police form. A paper that only speaks of a complaint is none.
 */
const TOP_LINES = 20;

const REPORT = String.raw`first\s+information\s+report|f\.\s?i\.\s?r\.?|fir`;
const COMPLAINT = String.raw`(?:(?:written|police|criminal|typed|signed)\s+)?complaint(?:\s+(?:letter|application|petition|form))?`;
const LOCAL = String.raw`प्रथम\s+(?:सूचना|इत्तिला)\s+(?:रिपोर्ट|प्रतिवेदन)|प्राथमिकी|प्रथम\s+खबर\s+अहवाल|(?:लिखित\s+)?शिकायत(?:\s+पत्र)?|शिकायती\s+पत्र|तहरीर|परिवाद`
  + String.raw`|(?:लेखी\s+)?तक्रार(?:\s+अर्ज)?|फिर्याद|પ્રથમ\s+(?:માહિતી|ઇત્તલા)\s+અહેવાલ|(?:લેખિત\s+)?ફરિયાદ(?:\s+અરજી)?`;
const ABOUT = String.raw`\s+(?:about|against|regarding|concerning|for|of|in\s+respect|under|u\/s|to\s+the\s+police)(?!\p{L})`;

const TITLE = new RegExp(String.raw`^(?:(?:true\s+)?copy\s+of\s+(?:the\s+)?)?(?:${REPORT}|${COMPLAINT}|${LOCAL})$|^${COMPLAINT}${ABOUT}`, 'iu');
/** The older forms print their number in front of the title and the number of the sheet behind it. */
const NUMBERED_TITLE = /^(?:.{0,16}\bform\s+no\W{0,3}\d+\W+)?first\s+information\s+report[\s\d.,_–-]*$/i;
const SUBJECT = /^(?:sub(?:ject)?|विषय|વિષય)\s*[.:：-]+\s*/iu;
/** Of a letter about a complaint, not one that is a complaint: an answer to it, or its number. */
const NOT_ITSELF = /(?<!\p{L})(?:reply|response|answer|acknowledge\w*|closed|closure|resolved|disposal|जवाब|उत्तर|निपटारा|निस्तारण)(?!\p{L})|complaint\s*(?:no\b|number|id\b|ref|#|\d)|(?:शिकायत|तक्रार|ફરિયાદ)\s*(?:संख्या|क्रमांक|नं|નંબર|\d)/iu;
const SUBJECT_IS = new RegExp(
  String.raw`^(?:${COMPLAINT}(?!\p{L})|(?:request|application)\s+(?:to|for)\s+(?:register|registering|lodge|lodging|file|filing|registration\s+of)\s+(?:an?\s+|the\s+)?(?:${REPORT}|${COMPLAINT})(?!\p{L}))`
  + String.raw`|(?:शिकायत|प्राथमिकी|एफ\.?\s?आई\.?\s?आर\.?|तक्रार|फिर्याद|ફરિયાદ)(?!\p{L}|\p{M})`, 'iu');

export function hasComplaintTitle(lines: string[]): boolean {
  return lines.map((line) => line.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, TOP_LINES).some((line) => {
    if (NOT_ITSELF.test(line)) return false;
    if (NUMBERED_TITLE.test(line)) return true;
    const subject = SUBJECT.exec(line);
    if (subject) return SUBJECT_IS.test(line.slice(subject[0].length));
    return TITLE.test(line.replace(/\s*\([^)]*\)$/, '').replace(/[\s:：.*_-]+$/, '').replace(/^[\s*_-]+/, ''));
  });
}

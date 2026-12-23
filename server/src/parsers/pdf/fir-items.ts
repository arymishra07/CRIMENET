/**
 * The numbered items of the First Information Report. The older forms of the states, filled in by hand, have the same
 * items as NCRB form I.I.F.-I in much the same words, but not its mark at the top. Of such a page a reader gets only
 * pieces, so what counts is how many different items stand close together, not which. The wording is that of the form:
 * a judgment speaks of an inquest report and of the reasons for the delay too, but not in these words.
 */
const ITEMS: RegExp[] = [
  /occurrence\s+of\s+offen[cs]e/gi,
  /information\s+received\s+at\s+(?:the\s+)?p\.?\s?s\b/gi,
  /general\s+diary\s+ref/gi,
  /type\s+of\s+information/gi,
  /(?:direction|distance)[^\n]{0,20}\bfrom\s+(?:the\s+)?p\.?\s?s\b/gi,
  /\blimits?\s+of\s+th[ei]s?\s+police\s+station/gi,
  /complainant\s*\W{0,3}\s*informant/gi,
  /(?:known|suspected)\W{1,4}(?:suspected|un\s?known)\W{1,4}(?:un\s?known\s+)?accused/gi,
  /reasons?\s+for\s+delay\s+in|delay\s+in\s+reporting\s+by/gi,
  /particulars\s+of\s+propert(?:y|ies)/gi,
  /total\s+value\s+of\s+propert/gi,
  /inquest\s+report\s*\W{0,3}\s*u\W{0,2}d\b|\bu\.?\s?d\.?\s+case\s+no/gi,
  /(?:f\.?\s?i\.?\s?r\.?|information)\s+contents/gi,
  /since\s+the\s+above\s+(?:report|information)/gi,
  /refused\s+investigation|on\s+point\s+of\s+jurisdiction/gi,
  /read\s+over\s+to\s*the\s+complainant\s*\W{0,3}\s*informant/gi,
  /admitted\s+to\s*be\s+correctly/gi,
];
/** As much text as the form has on one page. */
const ONE_PAGE = 5000;

/** The title counts for two. */
const TITLE = -1, TITLE_WORTH = 2;

/** The most different items of the form within one page of text, its title among them. */
export function itemsTogether(text: string): number {
  const found = [...ITEMS, /first\s+information\s+report/gi]
    .flatMap((item, i) => [...text.matchAll(item)].map(({ index }) => ({ kind: i === ITEMS.length ? TITLE : i, index })))
    .sort((a, b) => a.index - b.index);
  let most = 0;
  for (let from = 0; from < found.length; from++) {
    const kinds = new Set<number>();
    for (let i = from; i < found.length && found[i]!.index - found[from]!.index <= ONE_PAGE; i++) kinds.add(found[i]!.kind);
    most = Math.max(most, kinds.size + (kinds.has(TITLE) ? TITLE_WORTH - 1 : 0));
  }
  return most;
}

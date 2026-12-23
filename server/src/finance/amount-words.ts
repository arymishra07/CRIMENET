/** A sum written in words, English or Hindi. It is read whole or not at all: one unknown word makes it unknown. */
const list = (first: number, words: string) => words.split(' ').flatMap((spellings, i) => spellings.split('/').map((word) => [word, BigInt(first + i)] as const));

/** Hindi has a word of its own for every number up to a hundred. */
const HINDI = list(1, `एक दो तीन चार पांच छह/छः/छे/छ सात आठ नौ दस
  ग्यारह बारह तेरह चौदह पंद्रह/पन्द्रह/पंद्रह सोलह सत्रह/सतरह अठारह/अट्ठारह उन्नीस बीस
  इक्कीस बाईस/बाइस तेईस/तेइस चौबीस पच्चीस/पचीस छब्बीस सत्ताईस/सत्ताइस अट्ठाईस/अट्ठाइस/अठाईस उनतीस/उन्तीस तीस
  इकतीस/इकत्तीस बत्तीस तैंतीस/तेंतीस चौंतीस/चौतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस/उन्तालीस चालीस
  इकतालीस बयालीस/बियालीस तैंतालीस/तेंतालीस चौवालीस/चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास/उन्चास पचास
  इक्यावन बावन तिरपन/तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन/अठावन उनसठ साठ
  इकसठ बासठ तिरसठ/तिरेसठ चौंसठ/चौसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर
  इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर/पिचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी/उन्यासी अस्सी
  इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी/अठासी नवासी नब्बे
  इक्यानवे/इक्यानबे बानवे/बानबे तिरानवे/तिरानबे चौरानवे/चौरानबे पचानवे/पंचानवे/पचानबे/पंचानबे छियानवे/छियानबे सत्तानवे/सत्तानबे अट्ठानवे/अट्ठानबे/अठानवे निन्यानवे/निन्यानबे`.replace(/\s+/g, ' '));
/** One spelling for what is written with or without a dot below or a moon above. */
const spelled = (text: string) => text.normalize('NFC').replace(/\u093c/g, '').replace(/ँ/g, 'ं').toLowerCase();

const UNITS = new Map([...list(1, 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen/forteen fifteen sixteen seventeen eighteen nineteen'), ...HINDI.map(([word, value]) => [spelled(word), value] as const)]);
const TENS = new Map(list(2, 'twenty thirty forty/fourty fifty sixty seventy eighty ninety').map(([word, value]) => [word, value * 10n]));
const HUNDRED = /^(?:hundreds?|सौ)$/;
/** Shared with sums such as "1.25 lakh". */
const SCALES: Array<[RegExp, bigint]> = [
  [/^(?:crores?|करोड़?)$/, 10_000_000n], [/^millions?$/, 1_000_000n], [/^(?:lakhs?|lacs?|लाख)$/, 100_000n], [/^(?:thousands?|हज़?ार|हजार)$/, 1000n],
];
export const scaleOf = (word: string) => SCALES.find(([name]) => name.test(spelled(word)))?.[1] ?? null;
const RUPEES = /^(?:rupees?|rs|inr|रुपय[ेा]|रुपए|रूपय[ेा]|रुपयों|रु)$/;
const PAISE = /^(?:paise|paisa|पैसे|पैसा)$/;
const AND = /^(?:and|और|एवं|व)$/;

function numberIn(words: string[]): bigint | null {
  let [total, group, last] = [0n, 0n, 10n ** 12n];
  for (const word of words.filter((one) => !AND.test(one))) {
    const [unit, ten, scale] = [UNITS.get(word), TENS.get(word), scaleOf(word)];
    if (unit !== undefined && (group % 100n === 0n || (unit < 10n && /^[a-z]/.test(word) && group % 100n >= 20n && group % 10n === 0n))) group += unit;
    else if (ten !== undefined && group % 100n === 0n) group += ten;
    else if (HUNDRED.test(word) && group > 0n && group < 100n) group *= 100n;
    else if (scale !== null && group > 0n && scale < last) [total, group, last] = [total + group * scale, 0n, scale];
    else return null;
  }
  return total + group || null;
}

/** In minor units. */
export function amountInWords(text: string): bigint | null {
  const words = spelled(text).replace(/[-–.,/=*]+/g, ' ').trim().split(/\s+/).filter((word) => !/^(?:only|मात्र|केवल)$/.test(word));
  const paise = words.findIndex((word) => PAISE.test(word));
  const [before, after] = paise < 0 ? [words, []] : [words.slice(0, paise), words.slice(paise + 1)];
  // "... and forty paise", or "... and paise forty".
  const cut = paise < 0 || after.length > 0 ? before.length : before.findLastIndex((word) => AND.test(word) || RUPEES.test(word));
  if (cut < 0) return null;
  const whole = numberIn(before.slice(0, cut).filter((word) => !RUPEES.test(word)));
  const rest = paise < 0 ? 0n : numberIn(after.length > 0 ? after : before.slice(cut).filter((word) => !RUPEES.test(word)));
  return whole === null || rest === null || rest > 99n ? null : whole * 100n + rest;
}

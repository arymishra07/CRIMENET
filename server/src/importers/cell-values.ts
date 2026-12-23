/** What a cell says once the marks that programs put around a value are taken off. */

/** Excel's ways to keep a number as text: '9876543210, ="9876543210", and "'9876543210'" of some operators. */
export function cleanCell(raw: string | undefined): string {
  let text = (raw ?? '').replace(/\0/g, '').replace(/[\u00a0\u2007\u202f\u200b\ufeff]/g, ' ').trim();
  const formula = /^="(.*)"$/s.exec(text);
  if (formula) text = formula[1]!.trim();
  if (/^'[^']*'?$/.test(text)) text = text.replace(/^'|'$/g, '').trim();
  return text;
}

/** Banks and operators fill a value that does not apply with a dash or a word. */
export const isBlank = (text: string) => /^(?:[-–—.*]*|nil|null|n\/?a|none|undefined)$/i.test(text);

export const valueOrNull = (raw: string | undefined): string | null => {
  const text = cleanCell(raw);
  return isBlank(text) ? null : text;
};

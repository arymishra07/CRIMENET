/**
 * The models the second reader may use, with the provider's list price in US dollars for a million tokens, read on
 * 22 December 2026 (sources in docs/implementation/M20.md). A model without a price here is refused at the start:
 * what it costs could not be counted.
 */
export const CLAUDE_MODELS = {
  'claude-opus-5-6': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
} as const;

export type ClaudeModel = keyof typeof CLAUDE_MODELS;
export const CLAUDE_MODEL_NAMES = Object.keys(CLAUDE_MODELS) as [ClaudeModel, ...ClaudeModel[]];

/** What the second reader can be switched on for: a field of a police report, a bill or letter. */
export const SECOND_READER_FEATURES = ['fir-fields', 'bill-fields'] as const;
export type SecondReaderFeature = (typeof SECOND_READER_FEATURES)[number];

const listed = (value: string) => value.split(',').map((name) => name.trim()).filter(Boolean);
export const isFeatureList = (value: string): boolean => listed(value).every((name) => (SECOND_READER_FEATURES as readonly string[]).includes(name));
export const featuresIn = (value: string): SecondReaderFeature[] => SECOND_READER_FEATURES.filter((name) => listed(value).includes(name));

/** What a call record is, in words an officer reads. The stored types are the operator's codes. */
export const KIND_WORDS = { call: 'Call', message: 'Text message', data: 'Data session', other: 'Call, kind not given' } as const;

export function callWords(callType: string): string {
  if (callType.startsWith('VOICE')) return KIND_WORDS.call;
  if (callType.startsWith('SMS')) return KIND_WORDS.message;
  return callType === 'DATA' ? KIND_WORDS.data : KIND_WORDS.other;
}

/**
 * Postgres BigInt columns (file sizes, byte counters, sequence numbers) reach JSON
 * responses, event payloads and streams; `JSON.stringify` throws on them by default.
 * A value that fits a JSON number stays a number, a larger one becomes a string.
 */
declare global {
  interface BigInt {
    toJSON(): number | string;
  }
}

BigInt.prototype.toJSON = function toJSON(this: bigint): number | string {
  const asNumber = Number(this);
  return Number.isSafeInteger(asNumber) ? asNumber : this.toString();
};

export {};

/** Every kind of video and sound that the server takes has the same panel. */
export const isRecording = (type: string): boolean => /^(video|audio)\//.test(type);

const ist = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' });
export const indianTime = (at: string | number) => `${ist.format(new Date(at))} IST`;

/** 83.5 as 1:23.5. */
export function place(seconds: number): string {
  const whole = Math.round(seconds * 1000);
  const [h, m, s] = [Math.floor(whole / 3_600_000), Math.floor(whole / 60_000) % 60, (whole % 60_000) / 1000];
  const last = `${s < 10 ? '0' : ''}${s}`;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${last}` : `${m}:${last}`;
}

/** 1:23.5, 0:01:23.5 or 83.5 as seconds. Null when it is none of these. */
export function secondsFrom(typed: string): number | null {
  const parts = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)$/.exec(typed.trim());
  if (!parts) return null;
  const [h = 0, m = 0, s = 0] = parts.slice(1).map((part) => Number(part ?? 0));
  if (parts[2] !== undefined && s >= 60) return null;
  if (parts[1] !== undefined && m >= 60) return null;
  return h * 3600 + m * 60 + s;
}

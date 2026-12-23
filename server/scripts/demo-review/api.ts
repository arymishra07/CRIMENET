/** One signed-in officer, using the server's HTTP API as the web app does. */
import { browserCheck } from '../browser-check.js';

export interface Answer { status: number; message: string; data: any }

export class Officer {
  private cookie = '';
  /** `origin` is where officers open the web app. It differs from `address` only inside the stack's own network. */
  constructor(private readonly address: string, private readonly origin = address) {}

  static async signIn(address: string, role: 'INSPECTOR' | 'SUPERVISOR', origin = address): Promise<Officer> {
    const officer = new Officer(address, origin);
    const response = await officer.send('/api/auth/dev/sign-in', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(await browserCheck(address, 'sample-sign-in', {}, origin)) }, body: JSON.stringify({ role }),
    });
    if (!response.ok) throw new Error(`Sign-in failed with ${response.status}: ${await response.text()}`);
    officer.cookie = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
    return officer;
  }

  /** A request without an answer ends after a minute instead of holding up the script. */
  send(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${this.address}${path}`, { signal: AbortSignal.timeout(60_000), ...init, headers: { ...init.headers, Origin: this.origin, ...(this.cookie && { Cookie: this.cookie }) } });
  }

  private async read(response: Response): Promise<Answer> {
    const body = (await response.json()) as { message?: string; data?: unknown };
    return { status: response.status, message: body.message ?? '', data: body.data };
  }
  async get(path: string): Promise<Answer> {
    return this.read(await this.send(path));
  }
  async post(path: string, body: unknown): Promise<Answer> {
    return this.read(await this.send(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  }
  async upload(caseId: string, name: string, bytes: Buffer): Promise<Answer> {
    const form = new FormData();
    form.append('firAnswer', 'NOT_FIR');
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), `${name}.pdf`);
    return this.read(await this.send(`/api/evidence/cases/${caseId}`, { method: 'POST', body: form }));
  }
}

/** Asks until the answer is there. */
export async function until<T>(what: string, seconds: number, ask: () => Promise<T | null | undefined | false>): Promise<T> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await ask().catch(() => null);
    if (found) return found;
    if (Date.now() > end) throw new Error(`Gave up after ${seconds} s: ${what}`);
    await Bun.sleep(500);
  }
}

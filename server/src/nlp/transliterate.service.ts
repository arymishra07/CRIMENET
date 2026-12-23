import { env } from '../env.js';
import { isStarted } from '../config/optional-parts.js';
import { serviceHeaders } from '../utils/service-headers.js';
import { safeFetch } from '../utils/fetch.js';

export async function transliterateIndicToLatin(text: string): Promise<string> {
  if (!text) return text;
  
  // Basic check to see if it even contains Devnagari (or other Indic scripts if extended)
  if (!/[\u0900-\u097F]/.test(text) || env.NODE_ENV === 'test' || !isStarted(env, 'names')) {
    return text.toLowerCase();
  }

  try {
    const response = await safeFetch(`${env.NER_SERVICE_URL}/transliterate`, {
      method: 'POST',
      headers: serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ text }),
    });
    
    if (!response.ok) {
      return text.toLowerCase();
    }
    
    const data = (await response.json()) as { text: string };
    return data.text || text.toLowerCase();
  } catch (err) {
    return text.toLowerCase();
  }
}

/** A place as maps give it, `28.70410, 77.10250`: latitude first. Empty is no place; a string is what is wrong with it. */
export function placeFrom(typed: string): { latitude: number; longitude: number } | null | string {
  const text = typed.trim();
  if (!text) return null;
  const parts = /^(-?\d{1,3}(?:\.\d+)?)\s*°?\s*N?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*E?$/i.exec(text);
  const [latitude, longitude] = [Number(parts?.[1]), Number(parts?.[2])];
  if (!parts || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return 'Give the place as latitude and longitude, for example 28.70410, 77.10250.';
  // India lies between 6 and 38 degrees north and 68 and 98 degrees east; the other way round is the Arctic sea.
  if (latitude > 60 && longitude < 40) return 'Latitude comes first in the place, for example 28.70410, 77.10250.';
  return { latitude, longitude };
}

/** The designations as people say them. Any other is written as it is stored, in small letters. */
const NAMES: Record<string, string> = {
  STATION_HEAD: 'Station head (SHO)',
  CYBER_SECURITY_HEAD: 'Cyber security head',
  UPLOADER: 'Upload only',
  PROSECUTOR: 'Public prosecutor',
};

export function roleName(role: string): string {
  const words = role.replaceAll('_', ' ').toLowerCase();
  return NAMES[role] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

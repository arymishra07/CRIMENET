export const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
export const moment = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** "ACTIVE_INVESTIGATION" is how it is stored, not how it is said. */
export const inWords = (value: string) => {
    const lower = value.toLowerCase().replaceAll('_', ' ');
    return lower.charAt(0).toUpperCase() + lower.slice(1);
};

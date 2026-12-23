import { describe, expect, it } from 'bun:test';
import { spellingKey } from './spelling-key.js';

const key = (word: string) => spellingKey(word)?.key;
const oneSound = (a: string, b: string) => spellingKey(a)!.keys.some((one) => spellingKey(b)!.keys.includes(one));

describe('the sound of a name', () => {
  it.each([
    ['Kalindi', 'Kalindee'], ['Vasava', 'Wasawa'], ['Lakshmi', 'Laxmi'], ['Pooja', 'PUJA'], ['Zainab', 'Jainab'], ['Chaudhary', 'Choudhari'],
    ['Jadhav', 'Jadhao'], ['Sandhya', 'Sandhiya'], ['Dnyaneshwar', 'Gyaneshwar'], ['Qureshi', 'Kureshi'], ['Ayesha', 'Aisha'], ['Sayyed', 'Syed'],
    ['Kalindi', 'कालिंदी'], ['Kalindi', 'कालिन्दी'], ['Lakshmi', 'लक्ष्मी'], ['Mishra', 'मिश्र'], ['Zainab', 'ज़ैनब'],
    ['कालिंदी', 'કાલિંદી'], ['सुनीता', 'ਸੁਨੀਤਾ'], ['सुनीता', 'সুনীতা'],
  ])('is one for %s and %s', (a, b) => {
    expect(key(a)).toBe(key(b)!);
  });

  it.each([['Chandni', 'Chandani'], ['Chandni', 'चांदनी'], ['Harpreet', 'हरप्रीत'], ['Malviya', 'मालवीय'], ['Kushwaha', 'Kushawaha']])('allows for an a that is not spoken: %s and %s', (a, b) => {
    expect(oneSound(a, b)).toBe(true);
  });

  it.each([['Sunita', 'Sunil'], ['Geeta', 'Neeta'], ['Kavita', 'Savita'], ['Ramesh', 'Rajesh'], ['Rekha', 'देखा'], ['Karan', 'Kiran']])('is not one for %s and %s', (a, b) => {
    expect(oneSound(a, b)).toBe(false);
  });

  it('has nothing to say about letters it does not know', () => {
    expect(spellingKey('سنیتا')).toBeNull();
    expect(spellingKey('Сунита')).toBeNull();
  });
});

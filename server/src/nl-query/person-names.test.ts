import { describe, expect, it } from 'bun:test';
import { personNames } from './cypher-generator.service.js';

describe('names in a question', () => {
  it('takes people under any of the labels the extraction service uses, and nothing else', () => {
    const found = ['person', 'Witness', 'accused', 'location', 'phone'].map((label, i) => ({ label, text: `name${i}` }));
    expect(personNames(found)).toEqual(['name0', 'name1', 'name2']);
  });
});

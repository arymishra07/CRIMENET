import { describe, it, expect } from 'bun:test';
import { sensitiveMaskMiddleware } from './mask.middleware.js';

describe('Sensitive Identity Protection', () => {
  it('masks identity for sensitive individuals when not unmasked', () => {
    let sentJson: any;
    const req = { session: { unmaskedPersonIds: [] } } as any;
    const res = { 
      json: function(data: any) { sentJson = data; }
    } as any;
    
    let nextCalled = false;
    sensitiveMaskMiddleware(req, res, () => {
      nextCalled = true;
    });

    res.json({
      persons: [
        { id: 'p1', name: 'John', isMinor: false },
        { id: 'p2', name: 'Little Timmy', isMinor: true, phone: '555-1234' }
      ]
    });

    expect(nextCalled).toBeTrue();
    expect(sentJson.persons[0].name).toBe('John');
    expect(sentJson.persons[1].name).toBe('[REDACTED]');
    expect(sentJson.persons[1].phone).toBe('[REDACTED]');
    expect(sentJson.persons[1].isMinor).toBe(true);
  });

  const send = (body: unknown) => {
    let sent: any;
    const res = { json: (data: any) => { sent = data; } } as any;
    sensitiveMaskMiddleware({ session: {} } as any, res, () => {});
    res.json(body);
    return JSON.parse(JSON.stringify(sent));
  };

  it('leaves dates and decimals readable', () => {
    const decimal = { d: [1500], e: 3, toJSON: () => '1500.00' };
    const out = send({ items: [{ uploadedAt: new Date('2026-12-16T04:00:00.000Z'), amount: decimal }] });
    expect(out.items[0]).toEqual({ uploadedAt: '2026-12-16T04:00:00.000Z', amount: '1500.00' });
  });

  it('hides every name field of a protected person, and only of that person', () => {
    const minor = { id: 'p2', isMinor: true, fullName: 'A Child', aliases: ['Chotu'], dateOfBirth: new Date('2012-01-01') };
    const out = send({ people: [{ id: 'p1', isMinor: false, fullName: 'An Adult' }, minor] });
    expect(out.people[0].fullName).toBe('An Adult');
    expect(out.people[1]).toEqual({ id: 'p2', isMinor: true, fullName: '[REDACTED]', aliases: [], dateOfBirth: null });
  });
});

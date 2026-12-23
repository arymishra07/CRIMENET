import { describe, expect, it } from 'bun:test';
import { parseCsv } from './cell-tower.service.js';

describe('tower file parsing', () => {
  it('reads either column spelling and counts the rows it cannot use', () => {
    const { rows, dropped } = parseCsv('cell_id,LAC,lat,lon\n101,7,19.07,72.87\n,7,1,1\n');
    expect(rows.map((r) => [r.cellId, r.lac, r.lng])).toEqual([['101', '7', 72.87]]);
    expect(dropped).toBe(1);
  });

  it('reads the headings operators use, and a file saved by a spreadsheet', () => {
    const { rows, dropped } = parseCsv('\uFEFFCell ID,LAC,Latitude,Longitude,Site Address\n101,7,19.07,72.87,"Fictional Chowk, 2nd floor"\n102,7,19.08\n');
    expect(rows.map((r) => [r.cellId, r.lat, r.lng, r.address])).toEqual([['101', 19.07, 72.87, 'Fictional Chowk, 2nd floor'], ['102', 19.08, undefined, undefined]]);
    expect(dropped).toBe(0);
  });

  it('counts a row whose place is no place on earth as one it cannot use', () => {
    const { rows, dropped } = parseCsv('cellId,lac,lat,lng\n101,7,north,72.87\n102,7,190,72.87\n103,7,,\n');
    expect(rows.map((r) => r.cellId)).toEqual(['103']);
    expect(dropped).toBe(2);
  });

  it('says in words that a file is not a table', () => {
    expect(() => parseCsv('cellId,lac\n"101,7\n')).toThrow('This is not a table that can be read. Save the tower list as CSV and try again.');
  });

  it('keeps nothing from a file with other headers, and says how much it dropped', () => {
    expect(parseCsv('tower,area\n101,7\n')).toEqual({ rows: [], dropped: 1 });
  });
});

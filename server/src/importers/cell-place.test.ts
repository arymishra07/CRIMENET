import { describe, expect, test } from 'bun:test';
import { areaIn, cellOf, commonPlaces, pairOf, placeIn } from './cell-place.js';

describe('the cells of a call list', () => {
  test('hold their area code between country, network and cell', () => {
    expect(areaIn('405-54-12345-123456789')).toBe('12345');
    expect(areaIn('404_010_0321_77')).toBe('0321');
    // Whether the network has two digits or three cannot be known here.
    expect(areaIn('40410123456789')).toBeNull();
    expect(areaIn(null)).toBeNull();
  });

  test('are unknown when the list names only the network', () => {
    expect([cellOf('404-10--'), cellOf('---'), cellOf(''), cellOf(undefined)]).toEqual([null, null, null, null]);
    expect(cellOf('404-10-321-77')).toBe('404-10-321-77');
  });

  test('stand where the list says, latitude first', () => {
    expect(pairOf('25.12345/84.54321')).toEqual({ lat: 25.12345, lng: 84.54321 });
    expect(pairOf('25.1, 84.5')).toEqual({ lat: 25.1, lng: 84.5 });
    for (const nothing of ['', '-', '0/0', '0.0/0.0', '25.1', '95.1/84.5', 'north/east', '1/2/3']) expect(pairOf(nothing)).toBeNull();
  });

  test('get no place from half of one', () => {
    expect(placeIn({ firstCellLat: '25.1' }, 'first', 'C', '1')).toBeNull();
    expect(placeIn({ firstCellLat: '25.1', firstCellLng: '84.5' }, 'first', 'C', '1')).toEqual({ cellId: 'C', lac: '1', lat: 25.1, lng: 84.5 });
    expect(placeIn({ firstCellAddress: 'Near the market' }, 'first', 'C', '1')).toEqual({ cellId: 'C', lac: '1', address: 'Near the market' });
    expect(placeIn({ firstCellPlace: '25.1/84.5' }, 'first', 'C', null)).toBeNull();
  });

  test('get the place that most rows give', () => {
    const at = (lat: number) => ({ cellId: 'C', lac: '1', lat, lng: 84 });
    expect(commonPlaces([at(25), at(26), at(26)])).toEqual([at(26)]);
  });
});

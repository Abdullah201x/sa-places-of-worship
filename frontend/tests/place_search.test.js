import { describe, it, expect } from 'vitest';
import { searchPlaces } from '../src/place_search.js';
import { placePaletteItems } from '../src/palette.js';

const RIYADH = [24.7136, 46.6753];
const place = (osm_id, name, name_en, lat = 24.7, lon = 46.7, extra = {}) => ({
  properties: { osm_id, name, name_en, ...extra },
  geometry: { type: 'Point', coordinates: [lon, lat] },
});
const ids = (places, query, limit) => searchPlaces(places, query, RIYADH, limit).map(r => r.place.properties.osm_id);

describe('searchPlaces', () => {
  const places = [
    place(1, 'جامع الراجحي', 'Al-Rajhi Mosque'),
    place(2, 'مسجد قباء', 'Quba Mosque', 24.44, 39.62),
    place(3, 'قُبَاء', ''),
    place(4, '', ''),
  ];

  it('ignores diacritics, taa marbuta, "ال" and the word for mosque', () => {
    expect(ids(places, 'مسجد راجحى')).toEqual([1]);
    expect(ids(places, 'مسجد قباء')).toEqual([2, 3]); // the full name first, though further away
  });

  it('finds English names in any word order and part-typed words', () => {
    expect(ids(places, 'mosque QUBA')).toEqual([2]);
    expect(ids(places, 'al rajhi')).toEqual([1]);
    expect(ids(places, 'raj')).toEqual([1]);
  });

  it('puts the nearest first among mosques with the same name', () => {
    const same = [place(1, 'مسجد النور', '', 21.4, 39.8), place(2, 'مسجد النور', '', 24.71, 46.67)];
    expect(ids(same, 'النور')).toEqual([2, 1]);
    expect(ids(same, 'النور', 1)).toEqual([2]);
  });

  it('narrows by city, ranking name matches above city matches', () => {
    const list = [
      place(1, 'مسجد النور', '', 24.7, 46.7, { addr_city: 'جدة' }),
      place(2, 'مسجد النور', '', 21.4, 39.8, { addr_city: 'الرياض' }),
      place(3, 'مسجد جدة', '', 21.4, 39.8),
    ];
    expect(ids(list, 'النور الرياض')).toEqual([2]);
    expect(ids(list, 'جده')).toEqual([3, 1]);
  });

  it('finds a place by its new name after an edit', () => {
    const p = place(1, 'مسجد السلام', '');
    expect(ids([p], 'salam')).toEqual([]);
    p.properties.name_en = 'As-Salam Mosque';
    expect(ids([p], 'salam')).toEqual([1]);
  });

  it('returns nothing for empty or one-letter queries', () => {
    expect(ids(places, '')).toEqual([]);
    expect(ids(places, 'م')).toEqual([]);
  });
});

describe('placePaletteItems', () => {
  it('shows the other name, the region and the distance', () => {
    const [item] = placePaletteItems([place(1, 'مسجد قباء', 'Quba Mosque', 24.7136, 46.6753, { region_code: 'SA-01' })], 'quba', RIYADH);
    const plain = s => s.replace(/[\u2068\u2069]/g, '');
    expect({ ...item, sub_ar: plain(item.sub_ar), sub_en: plain(item.sub_en) }).toMatchObject({
      type: 'place', name_ar: 'مسجد قباء', name_en: 'Quba Mosque',
      sub_ar: 'Quba Mosque · منطقة الرياض · 0.0 كم من وسط الخارطة',
      sub_en: 'مسجد قباء · Riyadh Region · 0.0 km from map centre',
    });
  });
});

import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/app.js', () => ({ osmTypeOf: p => p.osm_type }));

const stored = {};
vi.stubGlobal('localStorage', { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = String(v); } });
vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} });
const tab = async () => {
  vi.resetModules();
  return (await import('../src/review.js')).ReviewMarks;
};
const place = id => ({ osm_type: 'way', osm_id: id, version: 1 });

beforeEach(() => { delete stored.gcc_review_marks; });

it('a mark made here keeps the ones made and cleared in another tab', async () => {
  const first = await tab();
  const second = await tab();
  first.set(place(1), 'fixed');
  second.get(place(1));
  first.set(place(2), 'skipped');
  first.clear(place(1));
  second.set(place(3), 'fixed');
  expect(Object.keys(JSON.parse(stored.gcc_review_marks))).toEqual(['way/2', 'way/3']);
});

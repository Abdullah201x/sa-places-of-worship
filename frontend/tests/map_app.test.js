import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
vi.stubGlobal('localStorage', storage());
vi.stubGlobal('sessionStorage', storage());
const toggles = { 'add-note-mode-toggle': { checked: false }, 'add-mosque-mode-toggle': { checked: false } };
vi.stubGlobal('document', {
  getElementById: id => toggles[id] || null, querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ setAttribute() {}, append() {}, classList: { add() {}, remove() {} }, addEventListener() {} }),
  addEventListener() {}, dispatchEvent() {},
});

vi.mock('../src/ui.js', () => ({ showToast() {}, showLoadingText() {}, openModal() {}, closeModal() {}, safeUrl: u => u }));
const { setKit } = await import('../src/map_kit.js');
const app = await import('../src/app.js');

const RIYADH = { lat: 24.7, lng: 46.7 };
const JEDDAH = { lat: 21.5, lng: 39.2 };
let center, notes;
const layer = () => ({ options: { maxZoom: 20, maxNativeZoom: 19 }, addTo() {}, redraw() {} });
const map = {
  getCenter: () => center, getZoom: () => 18, setMaxZoom: vi.fn(), hasLayer: () => true, removeLayer() {}, on() {}, nameButtons() {},
  getBounds: () => ({ getWest: () => center.lng, getEast: () => center.lng + 1, getSouth: () => center.lat, getNorth: () => center.lat + 1 }),
};
setKit({
  createMap: () => map,
  createBasemaps: () => ({ light: layer(), satellite: layer() }),
  createPlaceLayer: () => ({}),
  createNoteLayer: () => ({ addLayer: n => notes.push(n.popupHtml), clearLayers: () => { notes = []; } }),
  createNoteMarker: n => n,
});
// Tile probes: /tilemap/{z}/{y}/{x}/1/1
const probe = max => async url => ({ ok: true, status: 200, json: async () => ({ data: [Number(url.match(/tilemap\/(\d+)/)[1]) <= max ? 1 : 0] }) });

beforeEach(() => {
  center = RIYADH;
  notes = [];
  app.esriMaxZoomCache.clear();
  vi.stubGlobal('fetch', probe(19));
  app.initMap();
  app.setBasemap('satellite');
});

describe('satellite zoom cap', () => {
  it.each([
    ['offline', async () => { throw new TypeError('Failed to fetch'); }],
    ['rate limited', async () => ({ ok: false, status: 429 })],
  ])('keeps the zoom when Esri cannot be asked (%s), and asks again later', async (_, broken) => {
    await app.updateSatelliteZoomCap();
    app.esriMaxZoomCache.clear();
    map.setMaxZoom.mockClear();
    vi.stubGlobal('fetch', broken);
    await app.updateSatelliteZoomCap();
    expect(map.setMaxZoom).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', probe(17));
    await app.updateSatelliteZoomCap();
    expect(map.setMaxZoom).toHaveBeenLastCalledWith(18);
  });

  it('ignores an answer for a place the map has left', async () => {
    await app.updateSatelliteZoomCap();
    map.setMaxZoom.mockClear();
    center = JEDDAH;
    vi.stubGlobal('fetch', probe(14));
    const late = app.updateSatelliteZoomCap();
    center = RIYADH;
    await late;
    expect(map.setMaxZoom).not.toHaveBeenCalled();
  });
});

describe('nearby notes', () => {
  const note = text => ({ geometry: { coordinates: [46, 24] }, properties: { id: 1, comments: [{ text }] } });
  const pending = () => {
    const replies = [];
    vi.stubGlobal('fetch', () => new Promise(done => {
      replies.push(text => done({ ok: true, json: async () => ({ features: [note(text)] }) }));
    }));
    return replies;
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));

  it('shows the notes of the latest view when replies arrive out of order', async () => {
    const replies = pending();
    app.setAddNoteMode(true);
    app.loadNearbyNotes();
    replies[1]('new view');
    await settle();
    replies[0]('old view');
    await settle();
    expect(notes.join()).toContain('new view');
    app.setAddNoteMode(false);
  });

  it('adds no notes once the mode is off', async () => {
    const replies = pending();
    app.setAddNoteMode(true);
    app.setAddNoteMode(false);
    replies[0]('late');
    await settle();
    expect(notes).toEqual([]);
  });

  it('switches the add-note and add-mosque modes off for each other', () => {
    pending();
    app.setAddNoteMode(true);
    toggles['add-note-mode-toggle'].checked = true;
    app.setAddMosqueMode(true);
    expect([app.addNoteMode, toggles['add-note-mode-toggle'].checked]).toEqual([false, false]);
    app.setAddNoteMode(true);
    expect([app.addMosqueMode, toggles['add-mosque-mode-toggle'].checked]).toEqual([false, false]);
    app.setAddNoteMode(false);
  });
});

it('never labels a missing religion or denomination "undefined"', () => {
  expect(app.religionLabel(undefined)).toBe('unspecified');
  expect(app.denomLabel(undefined)).toBe('unspecified');
});

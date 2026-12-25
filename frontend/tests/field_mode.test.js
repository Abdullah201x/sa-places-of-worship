import { describe, it, expect, beforeEach, vi } from 'vitest';

class MockStorage {
  constructor() {
    this._s = {};
  }
  getItem(k) { return this._s[k] ?? null; }
  setItem(k, v) { this._s[k] = String(v); }
  removeItem(k) { delete this._s[k]; }
  clear() { this._s = {}; }
}

const mockLocal = new MockStorage();
const mockSession = new MockStorage();

vi.stubGlobal('localStorage', mockLocal);
vi.stubGlobal('sessionStorage', mockSession);

const { FIELD_RADIUS_M, computeHaversineDistance, findNearbyPlaces, queueSurveyAnswer, queuedSurveyAnswer, renderFieldSurveyorUI, SURVEY_QUESTIONS } = await import('../src/field_mode.js');
const { EditBatch, createBatchEditItem } = await import('../src/editing.js');

describe('Manara Field: Surveyor Mode', () => {
  beforeEach(() => {
    mockLocal.clear();
    mockSession.clear();
  });

  it('computeHaversineDistance calculates accurate geodesic distances', () => {
    // Distance between Kaaba (21.4225, 39.8262) and nearby point
    const d = computeHaversineDistance(21.4225, 39.8262, 21.4230, 39.8262);
    expect(d).toBeGreaterThan(50);
    expect(d).toBeLessThan(65);
  });

  it('findNearbyPlaces filters places within maxDist and sorts by distance', () => {
    const places = [
      { properties: { osm_id: 1, name: 'Far Mosque' }, lat: 24.7200, lon: 46.6800 },
      { properties: { osm_id: 2, name: 'Close Mosque' }, lat: 24.7138, lon: 46.6755 },
      { properties: { osm_id: 3, name: 'Very Far Mosque' }, lat: 24.7500, lon: 46.7000 },
    ];

    const nearby = findNearbyPlaces(places, 24.7136, 46.6753, 300);
    expect(nearby.length).toBe(1);
    expect(nearby[0].properties.osm_id).toBe(2);
    expect(nearby[0].distanceMeters).toBeLessThan(100);
  });

  it('queueSurveyAnswer adds survey tags to EditBatch with check_date', () => {
    const place = {
      properties: {
        osm_id: 12345,
        osm_type: 'way',
        version: 3,
        name: 'مسجد الإيمان',
      }
    };

    const queued = queueSurveyAnswer(place, 'female_prayer_room', 'yes');
    expect(queued).toBe(true);

    const items = EditBatch.items();
    expect(items.length).toBe(1);
    expect(items[0].id).toBe(12345);
    expect(items[0].edits.set.female).toBe('yes');
    expect(items[0].edits.set).not.toHaveProperty('female:prayer_room');
    expect(items[0].edits.set.check_date).toBeDefined();
    expect(items[0].source).toBe('survey');
  });

  it('a changed answer replaces the queued one and keeps the other fixes', () => {
    const props = { osm_id: 12345, osm_type: 'way', version: 3, name: 'مسجد الإيمان' };
    const place = { properties: props };
    queueSurveyAnswer(place, 'female_prayer_room', 'yes');
    queueSurveyAnswer(place, 'wheelchair_access', 'limited');
    EditBatch.add(createBatchEditItem(props, 'missing_name_en', 'Al-Iman Mosque'));
    expect(queueSurveyAnswer(place, 'female_prayer_room', 'no')).toBe(true);

    const items = EditBatch.items();
    expect(items.map(i => i.fixId)).toEqual(['female_prayer_room', 'wheelchair_access', 'missing_name_en']);
    expect(items[0].edits.set.female).toBe('no');
    expect(queuedSurveyAnswer(place, 'female_prayer_room')).toBe('no');
    expect(queuedSurveyAnswer(place, 'wheelchair_access')).toBe('limited');
    expect(queuedSurveyAnswer(place, 'place_of_worship_type')).toBeNull();
  });

  it('add() still refuses a second item for the same fix', () => {
    const props = { osm_id: 7, osm_type: 'way', version: 1, name: 'x' };
    expect(EditBatch.add(createBatchEditItem(props, 'missing_name_en', 'A'))).toBe(true);
    expect(EditBatch.add(createBatchEditItem(props, 'missing_name_en', 'B'))).toBe(false);
    expect(EditBatch.items()[0].edits.set['name:en']).toBe('A');
  });

  it('shows only the current answer as pressed, on click and when reopened', () => {
    const place = { properties: { osm_id: 9, osm_type: 'way', version: 1, name: 'x' }, distanceMeters: 40 };
    // Minimal stand-ins for the rendered buttons (the tests run without a DOM).
    const group = [];
    const button = (qId, val) => {
      const attrs = { 'data-place-index': '0', 'data-q-id': qId, 'data-val': val };
      const classes = new Set();
      const btn = {
        parentElement: { querySelectorAll: () => group },
        classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
        getAttribute: k => attrs[k],
        setAttribute: (k, v) => { attrs[k] = v; },
        addEventListener: (_, fn) => { btn.click = fn; },
        state: () => [classes.has('active'), attrs['aria-pressed']],
      };
      group.push(btn);
      return btn;
    };
    const yes = button('female_prayer_room', 'yes');
    const no = button('female_prayer_room', 'no');
    const container = { innerHTML: '', querySelectorAll: () => group };
    renderFieldSurveyorUI(container, 24.7, 46.6, [place]);
    expect(container.innerHTML).not.toContain('aria-pressed="true"');

    yes.click();
    no.click();
    expect(yes.state()).toEqual([false, 'false']);
    expect(no.state()).toEqual([true, 'true']);

    renderFieldSurveyorUI(container, 24.7, 46.6, [place]);
    const pressed = container.innerHTML.match(/<button[^>]*aria-pressed="true"[^>]*>/g);
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toContain('data-q-id="female_prayer_room" data-val="no"');
  });

  it('queues the selected way even when a nearby node has the same ID', () => {
    const places = ['node', 'way'].map(osm_type => ({
      properties: { osm_type, osm_id: 42, version: 1, name: osm_type }, distanceMeters: 20,
    }));
    const button = {
      parentElement: { querySelectorAll: () => [] },
      getAttribute: key => ({ 'data-place-index': '1', 'data-q-id': 'wheelchair_access', 'data-val': 'limited' })[key],
      addEventListener: (_, fn) => { button.click = fn; },
    };
    const container = { querySelectorAll: () => [button] };
    renderFieldSurveyorUI(container, 24.7, 46.6, places);
    expect(container.innerHTML).toContain('data-place-index="1"');
    button.click();
    expect(queuedSurveyAnswer(places[0], 'wheelchair_access')).toBeNull();
    expect(queuedSurveyAnswer(places[1], 'wheelchair_access')).toBe('limited');
  });

  it('asks mosque or musalla, without claiming to record Friday prayer', () => {
    const q = SURVEY_QUESTIONS.find(x => x.id === 'place_of_worship_type');
    expect(q.options.map(o => o.value)).toEqual(['mosque', 'musalla']);
    expect(JSON.stringify(q)).not.toMatch(/جمعة|جامع|Friday|Jumu|Grand/);
  });

  it('the empty message states the search radius', () => {
    const container = { innerHTML: '' };
    renderFieldSurveyorUI(container, 24.7, 46.6, []);
    expect(FIELD_RADIUS_M).toBe(500);
    expect(container.innerHTML).toContain('500');
    expect(container.innerHTML).not.toContain('300');
  });

  it('SURVEY_QUESTIONS contains the three essential worshipper amenities', () => {
    const questionIds = SURVEY_QUESTIONS.map(q => q.id);
    expect(questionIds).toContain('female_prayer_room');
    expect(questionIds).toContain('wheelchair_access');
    expect(questionIds).toContain('place_of_worship_type');
  });

  it('shows a place name from OSM as text, never as HTML', () => {
    const container = { innerHTML: '', querySelectorAll: () => [] };
    const place = { properties: { osm_id: 1, name: '<img src=x onerror=alert(1)>' }, distanceMeters: 40 };
    renderFieldSurveyorUI(container, 24.7, 46.6, [place]);
    expect(container.innerHTML).toContain('&lt;img');
    expect(container.innerHTML).not.toContain('<img');
  });
});

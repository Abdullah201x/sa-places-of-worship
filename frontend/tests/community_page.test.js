import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakePage, settle } from './fake_page.js';

vi.mock('../src/page.js', () => ({}));

const json = body => ({ ok: true, json: async () => body });
const history = code => ({
  history: [{ region_code: code, version: `v-${code}`, recorded_at: '2026-12-01T00:00:00Z', places_count: 5 }],
});

let page, section, answers;
beforeEach(() => {
  vi.resetModules();
  page = fakePage();
  section = page.make();
  page.doc.querySelectorAll = selector => (selector.includes('.community-section') ? [section] : []);
  answers = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Community page', () => {
  it('shows only the error when the statistics cannot be loaded, and the sections again on retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    await import('../src/community.js');
    await settle();
    expect(page.el('community-error').style.display).toBe('flex');
    expect(section.style.display).toBe('none');

    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    page.fire('btn-retry-load', 'click');
    expect(page.el('community-error').style.display).toBe('none');
    expect(section.style.display).toBe('');
  });

  it('keeps the history of the chosen region when an earlier one answers late', async () => {
    vi.stubGlobal('fetch', vi.fn(url => {
      const region = new URL(url, 'https://example.org').searchParams.get('region');
      if (region) return new Promise(resolve => { answers[region] = () => resolve(json(history(region))); });
      return Promise.resolve(json({ regions: [], history: [] }));
    }));
    await import('../src/community.js');
    await settle();

    const select = page.el('history-region-select');
    for (const code of ['SA-01', 'SA-02']) {
      select.value = code;
      page.fire(select, 'change');
    }
    answers['SA-02']();
    await settle();
    answers['SA-01']();
    await settle();
    expect(page.el('history-table-wrap').innerHTML).toContain('v-SA-02');

    // The late answer is kept for its own region.
    select.value = 'SA-01';
    page.fire(select, 'change');
    await settle();
    expect(page.el('history-table-wrap').innerHTML).toContain('v-SA-01');
  });
});

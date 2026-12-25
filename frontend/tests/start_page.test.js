import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakePage, settle } from './fake_page.js';

const ISSUE = { osm_type: 'node', osm_id: 1, version: 3, name: 'مسجد التقوى', name_original: 'مسجد التقوى' };

let page, answer;
beforeEach(async () => {
  vi.resetModules();
  page = fakePage();
  vi.doMock('../src/i18n.js', async original => {
    const i18n = await original();
    return { ...i18n, setLanguage() {} };
  });
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => {
    answer = issues => resolve({ ok: true, json: async () => ({ issues }) });
  })));
  await import('../src/start.js');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const queue = () => page.el('queue-container').innerHTML;

describe('Start page on a language change', () => {
  it('still says the list is loading, not that every mosque was reviewed', async () => {
    page.fire('btn-toggle-lang', 'click');
    expect(queue()).toContain('جاري تجهيز قائمة المساجد');
    expect(queue()).not.toContain('تم استعراض جميع المساجد');

    answer([ISSUE]);
    await settle();
    expect(queue()).toContain('Al-Taqwa Mosque');
  });

  it('keeps the name the user typed', async () => {
    answer([ISSUE]);
    await settle();
    page.el('input-suggested-name').value = 'Taqwa Mosque';
    page.fire('input-suggested-name', 'input');
    page.fire('btn-toggle-lang', 'click');
    expect(queue()).toContain('value="Taqwa Mosque"');
  });

  it('keeps a save under way locked', async () => {
    const { OsmApi } = await import('../src/osm_api.js');
    vi.spyOn(OsmApi, 'token').mockReturnValue('test');
    vi.spyOn(OsmApi, 'applyEdits').mockReturnValue(new Promise(() => {}));
    answer([ISSUE]);
    await settle();
    const button = page.el('btn-accept-save');
    page.el('input-suggested-name').value = 'Taqwa Mosque';
    page.fire(button, 'click');
    expect(button.disabled).toBe(true);
    button.disabled = false; // the page draws a new button
    page.fire('btn-toggle-lang', 'click');
    expect(button.disabled).toBe(true);
  });
});

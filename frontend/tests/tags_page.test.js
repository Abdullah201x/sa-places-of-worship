import { describe, it, expect, vi, afterAll } from 'vitest';
import { fakePage } from './fake_page.js';

const page = fakePage();
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
vi.mock('../src/i18n.js', async original => ({ ...await original(), setLanguage() {} }));
const { createTagCard } = await import('../src/tags.js');
afterAll(() => vi.unstubAllGlobals());

describe('Tag directory page', () => {
  it('focuses the search box with /, but leaves typing in another field alone', () => {
    const search = page.el('tag-search-input');
    search.select = () => {};
    const focus = vi.spyOn(search, 'focus');
    page.fire(page.win, 'keydown', { key: '/', target: { closest: () => ({}) } });
    page.fire(page.win, 'keydown', { key: '/', ctrlKey: true, target: { closest: () => null } });
    expect(focus).not.toHaveBeenCalled();
    page.fire(page.win, 'keydown', { key: '/', target: { closest: () => null } });
    expect(focus).toHaveBeenCalledOnce();
  });

  it('uses Western digits whatever the locale of the browser', () => {
    const original = Number.prototype.toLocaleString;
    const spy = vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (locale = 'ar-SA', options) {
      return original.call(this, locale, options);
    });
    const { innerHTML } = createTagCard({ key: 'name', usage_sa: { count: 14022, with_key: { religion: 1234 } } }, 'ar');
    spy.mockRestore();
    expect(innerHTML).toContain('14,022');
    expect(innerHTML).toContain('(1,234)');
  });
});

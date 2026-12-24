import { describe, it, expect, vi } from 'vitest';

// tags.js fills its page as soon as it loads, so it needs a small stand-in for one.
const element = () => ({
  dataset: {}, style: {}, innerHTML: '', addEventListener() {}, setAttribute() {}, appendChild() {},
  querySelector: () => null, querySelectorAll: () => [],
});
vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
vi.stubGlobal('window', { addEventListener() {}, location: { hash: '', search: '', pathname: '/tags' } });
vi.stubGlobal('document', { ...element(), documentElement: element(), body: element(), createElement: element, getElementById: () => null });
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));

vi.mock('../src/i18n.js', async original => ({ ...await original(), setLanguage() {} }));

const { createTagCard } = await import('../src/tags.js');

describe('Tag card', () => {
  it('shows a tag key from OSM as text, never as HTML', () => {
    const doc = { key: 'amenity', usage_sa: { count: 3, with_key: { '<img src=x>': 2 } } };
    const { innerHTML } = createTagCard(doc, 'en');
    expect(innerHTML).toContain('&lt;img src=x&gt; (2)');
    expect(innerHTML).not.toContain('<img');
  });
});

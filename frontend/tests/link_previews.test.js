import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { previewTags } from '../link_previews.js';

const root = path.resolve(__dirname, '..');
const pages = ['index', 'about', 'community', 'data', 'guides', 'privacy', 'start', 'tags', 'tasks'];

describe('link previews', () => {
  it.each(pages)('%s.html has a title, description, address and picture', page => {
    const tags = previewTags(fs.readFileSync(path.join(root, `${page}.html`), 'utf8'));
    for (const property of ['og:title', 'og:description', 'og:url', 'og:image']) {
      expect(tags).toMatch(new RegExp(`<meta property="${property}" content="[^"]{10,}">`));
    }
    expect(tags).toContain(`content="https://manara.saudiosm.org/${page === 'index' ? '' : page}"`);
  });

  it('adds nothing to a page without a canonical address', () => {
    expect(previewTags('<title>x</title>')).toBe('');
  });

  it('the picture is a 1200x630 PNG small enough for WhatsApp', () => {
    const png = fs.readFileSync(path.join(root, 'public/social-card.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(png.length).toBeLessThan(300_000);
  });
});

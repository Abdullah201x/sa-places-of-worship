import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import '../src/translations_static.js';
import { STATIC_EN } from '../src/i18n.js';
import { siteNavigation } from '../navigation.js';

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const PAGES = ['about', 'community', 'data', 'guides', 'privacy', 'start', 'tags', 'tasks'];

describe('Public pages', () => {
  it.each(PAGES)('/%s has English for its Arabic labels and loads it', name => {
    const html = siteNavigation.transformIndexHtml.handler(read(`${name}.html`), { filename: `${name}.html` });
    const labels = [...html.matchAll(/(?:aria-label|placeholder|title)="([^"]*\p{Script=Arabic}[^"]*)"/gu)].map(m => m[1]);
    expect(labels.filter(label => !STATIC_EN[label])).toEqual([]);

    const script = html.match(/src="\/src\/(\w+\.js)"/)[1];
    const source = read(`src/${script}`);
    expect(source.includes('./translations_static.js') || source.includes('./page.js')).toBe(true);
  });

  it('style the messages of showToast()', () => {
    expect(read('src/styles/page.css')).toContain("@import './identity.css'");
    expect(read('src/styles/identity.css')).toMatch(/\.toast-notification \{\s*position: fixed/);
  });

  it('sort the regions table with buttons a keyboard can reach', () => {
    const headers = read('community.html').match(/<th data-sort[\s\S]*?<\/th>/g);
    expect(headers).toHaveLength(7);
    headers.forEach(th => expect(th).toMatch(/aria-sort="\w+">\s*<button type="button">/));
  });
});

import { expect, test as base } from '@playwright/test';

const SITE = 'https://localhost:8000';
const BLANK_TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=', 'base64');

export const test = base.extend({
  offlineBackend: [async ({ page }, use) => {
    await page.route(
      url => url.origin === SITE && /^\/(api|auth)\//.test(url.pathname),
      route => route.fulfill({ status: 503, json: { detail: 'Backend unavailable in smoke tests' } }),
    );
    // MapLibre's idle event should not depend on live raster tile providers.
    await page.route(
      url => url.hostname.endsWith('.basemaps.cartocdn.com') ||
        (url.hostname === 'server.arcgisonline.com' && url.pathname.includes('/tile/')),
      route => route.fulfill({
        contentType: 'image/png', body: BLANK_TILE, headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await use();
  }, { auto: true }],
});

// Collects what must never happen on any page: uncaught errors, CSP violations
// and failed requests. Backend calls (/api, /auth) are ignored because the smoke
// tests run without the FastAPI backend, and so are optional generated overlays.
export function watchPage(page) {
  const problems = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on('console', m => {
    if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(`csp: ${m.text().slice(0, 200)}`);
  });
  page.on('response', r => {
    const url = new URL(r.url());
    if (r.status() < 400 || url.origin !== SITE) return;
    if (/^\/(api|auth|region|place)\//.test(url.pathname)) return;
    if (url.pathname.endsWith('.pmtiles')) return;
    problems.push(`http ${r.status()}: ${url.pathname}`);
  });
  return problems;
}

// Loads a page and waits for DOM ready + settle time.
// Avoid 'networkidle' because background proxy calls (/api) and tile streaming
// cause networkidle to hang or delay 30s+ on every navigation.
export async function open(page, path, { settle = 1000 } = {}) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  const overlay = page.locator('#loading-overlay');
  if (await overlay.count() > 0) {
    // SwiftShader can delay DOM polling while the first full-data desktop map renders.
    await expect(overlay).toHaveClass(/\b(?:hidden|error)\b/, { timeout: 60_000 });
    expect(await overlay.getAttribute('class'), await overlay.innerText()).toMatch(/\bhidden\b/);
  }
  await page.waitForTimeout(settle);
}

// "1,439 in view" -> 1439
export async function viewCount(page) {
  const text = await page.locator('#sb-visible-count').textContent();
  return Number(text.replace(/[^\d]/g, ''));
}

// Centre of the map element, where a permalinked place sits.
export async function mapCentre(page) {
  const box = await page.locator('#map').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export { expect };

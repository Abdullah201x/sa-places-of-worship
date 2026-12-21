import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function loadSw(fetch = () => Promise.resolve({ status: 200, clone: () => ({}) }), cached) {
  const src = readFileSync(fileURLToPath(new URL('../public/sw.js', import.meta.url)), 'utf8');
  const listeners = {};
  const put = vi.fn();
  const cache = { put, addAll: () => Promise.resolve() };
  const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting() {}, clients: { claim() {} } };
  const caches = { open: () => Promise.resolve(cache), match: () => Promise.resolve(cached), keys: () => Promise.resolve([]) };
  new Function('self', 'caches', 'fetch', 'URL', src)(self, caches, fetch, URL);
  return { fetchHandler: listeners.fetch, put };
}

async function dispatch(fetchHandler, url, mode) {
  let pending;
  fetchHandler({ request: { url, mode, method: 'GET', headers: { get: () => null } }, respondWith: p => { pending = p; } });
  const response = await pending;
  await new Promise(r => setTimeout(r, 0));
  return response;
}

describe('service worker', () => {
  it('loads fresh HTML despite a cached navigation response', async () => {
    const fresh = { status: 200, clone: () => ({}) };
    const { fetchHandler } = loadSw(() => Promise.resolve(fresh), { status: 200 });
    expect(await dispatch(fetchHandler, 'https://manara.saudiosm.org/', 'navigate')).toBe(fresh);
  });

  it('serves cached HTML when offline', async () => {
    const cached = { status: 200 };
    const { fetchHandler } = loadSw(() => Promise.reject(new Error('offline')), cached);
    expect(await dispatch(fetchHandler, 'https://manara.saudiosm.org/', 'navigate')).toBe(cached);
  });

  it('never caches the live places delta', async () => {
    const { fetchHandler, put } = loadSw();
    await dispatch(fetchHandler, 'https://manara.saudiosm.org/api/v1/places/live?since=2026-11-25T00:00:00Z');
    expect(put).not.toHaveBeenCalled();
  });

  it.each(['/api/v1/me', '/api/v1/ai/detections', '/data/suggested_mosques_sa.geojson?v=1'])(
    'does not keep restricted review data in the offline cache (%s)', async path => {
      const { fetchHandler, put } = loadSw();
      await dispatch(fetchHandler, 'https://manara.saudiosm.org' + path);
      expect(put).not.toHaveBeenCalled();
    });

  it('still caches other API responses (sanity check of the harness)', async () => {
    const { fetchHandler, put } = loadSw();
    await dispatch(fetchHandler, 'https://manara.saudiosm.org/api/v1/meta');
    expect(put).toHaveBeenCalled();
  });
});

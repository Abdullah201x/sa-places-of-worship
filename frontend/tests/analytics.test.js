// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let script, onClick, loaded;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'test-id');
  script = { dataset: {}, addEventListener: (type, fn) => { loaded = fn; } };
  vi.stubGlobal('window', {});
  vi.stubGlobal('document', {
    documentElement: { lang: 'ar' },
    addEventListener: (type, fn) => { onClick = fn; },
    createElement: () => script,
    querySelector: () => script,
    head: { appendChild: vi.fn() },
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('analytics', () => {
  it('keeps the map position out of the statistics', async () => {
    const { initAnalytics } = await import('../src/analytics.js');
    initAnalytics();
    expect(script.dataset).toMatchObject({
      websiteId: 'test-id', excludeHash: 'true', doNotTrack: 'true', performance: 'true', errors: 'true',
    });
  });

  it('tracks editor links by delegation', async () => {
    const { initAnalytics } = await import('../src/analytics.js');
    initAnalytics();
    window.umami = { track: vi.fn() };
    onClick({ target: { closest: s => s.includes('#btn-edit-josm') ? {} : null } });
    expect(window.umami.track).toHaveBeenCalledWith('Open editor', { editor: 'JOSM' });
  });

  it('holds a startup error until the tracker has loaded', async () => {
    const { reportError } = await import('../src/analytics.js');
    const error = new Error('boom');
    reportError(error);
    window.umami = { captureException: vi.fn() };
    loaded();
    expect(window.umami.captureException).toHaveBeenCalledWith(error);
  });
});

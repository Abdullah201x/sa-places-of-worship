import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../vite.config.js';

const caddyfile = fs.readFileSync(new URL('../../deploy/Caddyfile.container', import.meta.url), 'utf8');

describe('Permissions-Policy', () => {
  const policies = [...caddyfile.matchAll(/^\s*Permissions-Policy "([^"]+)"/gm)].map(m => m[1]);

  it('lets field mode use geolocation and blocks the rest', () => {
    expect(policies).toHaveLength(1);
    expect(policies[0].split(', ').sort()).toEqual(['camera=()', 'geolocation=(self)', 'microphone=()', 'payment=()']);
  });

  it('is the same in vite preview', () => {
    expect(config.preview.headers['Permissions-Policy']).toBe(policies[0]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

let stored;
const load = async () => {
  vi.resetModules();
  return (await import('../src/review_answers.js')).ReviewAnswers;
};

beforeEach(() => {
  stored = {};
  vi.stubGlobal('localStorage', { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ answers: {} }) })));
});

describe('review answers', () => {
  it('keeps a guest answer in the browser and sends nothing', async () => {
    const answers = await load();
    expect(await answers.save('gap', '1,2', 'dismissed')).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect((await load()).get('gap', '1,2')).toBe('dismissed');
  });

  it('stores before it sends, so a page closed at once loses nothing', async () => {
    stored.osm_access_token = 'x';
    const answers = await load();
    const saving = answers.save('issue', 'way/1@2/missing_name', 'unsure');
    expect(JSON.parse(stored.manara_review_answers)['issue/way/1@2/missing_name'].answer).toBe('unsure');
    expect(await saving).toBe(true);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/v1/reviews/answers');
    expect(JSON.parse(options.body)).toEqual({ kind: 'issue', ref: 'way/1@2/missing_name', answer: 'unsure' });
    expect(options.headers['X-Manara-CSRF']).toBe('1');
  });

  it.each([['refuses', async () => ({ ok: false })], ['is unreachable', async () => { throw new Error('offline'); }]])(
    'says so and keeps the answer when the server %s', async (_, reply) => {
      stored.osm_access_token = 'x';
      vi.stubGlobal('fetch', vi.fn(reply));
      const answers = await load();
      expect(await answers.save('wiki', 'Q55', 'confirmed')).toBe(false);
      expect((await load()).get('wiki', 'Q55')).toBe('confirmed');
    });

  it('sends a changed answer only after the one before it has arrived', async () => {
    stored.osm_access_token = 'x';
    const replies = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { replies.push(() => done({ ok: true })); })));
    const answers = await load();
    const saves = [answers.save('wiki', 'Q1', 'confirmed'), answers.save('wiki', 'Q1', 'unsure')];
    const other = answers.save('wiki', 'Q2', 'dismissed');
    const sent = () => fetch.mock.calls.map(([, o]) => JSON.parse(o.body)).map(b => `${b.ref} ${b.answer}`);
    await vi.waitFor(() => expect(sent()).toEqual(['Q1 confirmed', 'Q2 dismissed']));
    replies[0]();
    await vi.waitFor(() => expect(sent()).toContain('Q1 unsure'));
    replies.slice(1).forEach(reply => reply());
    expect(await Promise.all([...saves, other])).toEqual([true, true, true]);
    expect(JSON.parse(stored.manara_review_answers)['wiki/Q1']).toEqual({ answer: 'unsure', sent: true });
  });

  it('takes answers from other devices but never over one that is not sent yet', async () => {
    const answers = await load();
    await answers.save('wiki', 'Q1', 'confirmed');
    stored.osm_access_token = 'x';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ answers: { 'wiki/Q1': 'unsure', 'wiki/Q2': 'dismissed' } }) })));
    await answers.sync();
    expect(answers.get('wiki', 'Q1')).toBe('confirmed');
    expect(answers.get('wiki', 'Q2')).toBe('dismissed');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

let stored;
const load = async () => {
  vi.resetModules();
  return (await import('../src/review_answers.js')).ReviewAnswers;
};
const read = () => JSON.parse(stored.manara_review_answers);

beforeEach(() => {
  stored = {};
  vi.stubGlobal('localStorage', { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ answers: {} }) })));
});

describe('review answers', () => {
  it('keeps answers in memory when the browser blocks storage reads', async () => {
    localStorage.getItem = () => { throw new Error('SecurityError'); };
    const answers = await load();
    expect(await answers.save('wiki', 'Q1', 'confirmed')).toBe(true);
    expect(answers.get('wiki', 'Q1')).toBe('confirmed');
    expect(await answers.resend()).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['the same tab', 'another tab'])('keeps a newer answer saved in %s during sync', async tab => {
    stored.osm_access_token = 'x';
    const answers = await load();
    const editor = tab === 'the same tab' ? answers : await load();
    await answers.save('wiki', 'Q1', 'confirmed');
    let reply;
    fetch.mockResolvedValueOnce({ ok: true, json: () => new Promise(resolve => { reply = resolve; }) });
    const sync = answers.sync();
    await vi.waitFor(() => expect(reply).toBeDefined());
    await editor.save('wiki', 'Q1', 'unsure');
    reply({ answers: { 'wiki/Q1': 'confirmed', 'wiki/Q2': 'dismissed' } });
    await sync;
    expect(read()['wiki/Q1']).toEqual({ answer: 'unsure', sent: true });
    expect(answers.get('wiki', 'Q2')).toBe('dismissed');
  });

  it('leaves a queued change pending if the mapper signs out before it sends', async () => {
    stored.osm_access_token = 'x';
    const answers = await load();
    let finish;
    fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = answers.save('wiki', 'Q1', 'confirmed');
    await vi.waitFor(() => expect(finish).toBeDefined());
    const second = answers.save('wiki', 'Q1', 'unsure');
    delete stored.osm_access_token;
    finish({ ok: true });
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(read()['wiki/Q1']).toEqual({ answer: 'unsure' });
  });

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

  it('keeps what another tab stored since this one read the answers', async () => {
    const first = await load();
    const second = await load();
    await first.save('wiki', 'Q1', 'confirmed');
    second.get('wiki', 'Q1');
    await first.save('wiki', 'Q2', 'dismissed');
    await first.save('wiki', 'Q1', 'unsure');
    await second.save('wiki', 'Q3', 'confirmed');
    expect(read()).toEqual({ 'wiki/Q1': { answer: 'unsure' }, 'wiki/Q2': { answer: 'dismissed' }, 'wiki/Q3': { answer: 'confirmed' } });
  });

  it('does not put an answer back that another tab changed while it was being sent', async () => {
    stored.osm_access_token = 'x';
    const answers = await load();
    let done;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { done = resolve; })));
    const saving = answers.save('wiki', 'Q1', 'confirmed');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    stored.manara_review_answers = JSON.stringify({ 'wiki/Q1': { answer: 'dismissed' } });
    done({ ok: true });
    await saving;
    expect(read()['wiki/Q1']).toEqual({ answer: 'dismissed' });
  });

  it('keeps every answer of this page when the browser store is full', async () => {
    const answers = await load();
    await answers.save('wiki', 'Q1', 'confirmed');
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    await answers.save('wiki', 'Q1', 'unsure');
    await answers.save('wiki', 'Q2', 'dismissed');
    expect(answers.get('wiki', 'Q1')).toBe('unsure');
    expect(answers.get('wiki', 'Q2')).toBe('dismissed');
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

  it('resends nothing and returns the waiting count when signed out', async () => {
    stored.manara_review_answers = JSON.stringify({
      'wiki/Q1': { answer: 'confirmed' },
      'wiki/Q2': { answer: 'unsure' },
      'wiki/Q3': { answer: 'dismissed', sent: true },
    });
    const answers = await load();
    expect(await answers.resend()).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resends an answer with a multi-slash key split at the first slash', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'issue/way/123@4/missing_name': { answer: 'unsure' },
      'wiki/Q1': { answer: 'confirmed', sent: true },
    });
    const answers = await load();
    expect(await answers.resend()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/v1/reviews/answers');
    expect(options.method).toBe('PUT');
    expect(options.headers).toEqual({ 'Content-Type': 'application/json', 'X-Manara-CSRF': '1' });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(options.body)).toEqual({ kind: 'issue', ref: 'way/123@4/missing_name', answer: 'unsure' });
    expect(read()['issue/way/123@4/missing_name']).toEqual({ answer: 'unsure', sent: true });
  });

  it('resends waiting answers in order and persists each before the next', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'wiki/A': { answer: 'confirmed' },
      'wiki/B': { answer: 'unsure' },
      'wiki/C': { answer: 'dismissed' },
    });
    const seen = [];
    vi.stubGlobal('fetch', vi.fn(async (_, options) => {
      const body = JSON.parse(options.body);
      seen.push({ ref: body.ref, stored: read() });
      return { ok: true };
    }));
    const answers = await load();
    expect(await answers.resend()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(seen.map(call => call.ref)).toEqual(['A', 'B', 'C']);
    expect(seen[1].stored['wiki/A']).toEqual({ answer: 'confirmed', sent: true });
    expect(seen[2].stored['wiki/B']).toEqual({ answer: 'unsure', sent: true });
    expect(read()).toEqual({
      'wiki/A': { answer: 'confirmed', sent: true },
      'wiki/B': { answer: 'unsure', sent: true },
      'wiki/C': { answer: 'dismissed', sent: true },
    });
  });

  it('sends at most 50 waiting answers in one resend call', async () => {
    stored.osm_access_token = 'x';
    const initial = {};
    for (let i = 0; i < 60; i++) initial[`wiki/Q${i}`] = { answer: 'confirmed' };
    stored.manara_review_answers = JSON.stringify(initial);
    const answers = await load();
    expect(await answers.resend()).toBe(10);
    expect(fetch).toHaveBeenCalledTimes(50);
    const after = read();
    expect(after['wiki/Q0'].sent).toBe(true);
    expect(after['wiki/Q49'].sent).toBe(true);
    expect(after['wiki/Q50'].sent).toBeUndefined();
    expect(Object.values(after).filter(entry => entry.sent).length).toBe(50);
  });

  it.each([
    ['throws', async () => { throw new Error('offline'); }],
    ['answers 401', async () => ({ ok: false, status: 401 })],
    ['answers 403', async () => ({ ok: false, status: 403 })],
    ['answers 429', async () => ({ ok: false, status: 429 })],
    ['answers 500', async () => ({ ok: false, status: 500 })],
    ['answers without a status', async () => ({ ok: false })],
  ])('stops when the server %s', async (_, failure) => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'wiki/A': { answer: 'confirmed' },
      'wiki/B': { answer: 'unsure' },
      'wiki/C': { answer: 'dismissed' },
    });
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      call++;
      return call === 1 ? { ok: true } : failure();
    }));
    const answers = await load();
    expect(await answers.resend()).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(2);
    const after = read();
    expect(after['wiki/A']).toEqual({ answer: 'confirmed', sent: true });
    expect(after['wiki/B']).toEqual({ answer: 'unsure' });
    expect(after['wiki/C']).toEqual({ answer: 'dismissed' });
  });

  it('skips a permanent 4xx rejection and continues with the remaining answers', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'wiki/A': { answer: 'confirmed' },
      'wiki/B': { answer: 'unsure' },
      'wiki/C': { answer: 'dismissed' },
    });
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      call++;
      return call === 1 ? { ok: false, status: 422 } : { ok: true };
    }));
    const answers = await load();
    expect(await answers.resend()).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    const after = read();
    expect(after['wiki/A']).toEqual({ answer: 'confirmed' });
    expect(after['wiki/B']).toEqual({ answer: 'unsure', sent: true });
    expect(after['wiki/C']).toEqual({ answer: 'dismissed', sent: true });
  });

  it('lets save wait for an in-flight resend and keeps the newer answer', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({ 'wiki/Q1': { answer: 'confirmed' } });
    const replies = [];
    vi.stubGlobal('fetch', vi.fn((_, options) => new Promise(done => {
      replies.push({ body: JSON.parse(options.body), done });
    })));
    const answers = await load();
    const resending = answers.resend();
    expect(fetch).toHaveBeenCalledTimes(1);
    const saving = answers.save('wiki', 'Q1', 'unsure');
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);
    replies[0].done({ ok: true });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(replies[1].body).toEqual({ kind: 'wiki', ref: 'Q1', answer: 'unsure' });
    replies[1].done({ ok: true });
    expect(await resending).toBe(1);
    expect(await saving).toBe(true);
    expect(read()['wiki/Q1']).toEqual({ answer: 'unsure', sent: true });
  });

  it('lets resend wait for an in-flight save and skip the answer already sent', async () => {
    stored.osm_access_token = 'x';
    const replies = [];
    vi.stubGlobal('fetch', vi.fn((_, options) => new Promise(done => {
      replies.push({ body: JSON.parse(options.body), done });
    })));
    const answers = await load();
    const saving = answers.save('wiki', 'Q1', 'confirmed');
    const resending = answers.resend();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(replies[0].body).toEqual({ kind: 'wiki', ref: 'Q1', answer: 'confirmed' });
    replies[0].done({ ok: true });
    expect(await Promise.all([saving, resending])).toEqual([true, 0]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(read()['wiki/Q1']).toEqual({ answer: 'confirmed', sent: true });
  });

  it('deduplicates concurrent resend calls', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'wiki/Q1': { answer: 'confirmed' },
      'wiki/Q2': { answer: 'unsure' },
    });
    const replies = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { replies.push(() => done({ ok: true })); })));
    const answers = await load();
    const first = answers.resend();
    const second = answers.resend();
    expect(second).toBe(first);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    replies[0]();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    replies[1]();
    expect(await Promise.all([first, second])).toEqual([0, 0]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await answers.resend()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('leaves a new guest answer waiting when the user signs out during a batch', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({
      'wiki/A': { answer: 'confirmed' },
      'wiki/B': { answer: 'unsure' },
    });
    const replies = [];
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(() => {
      calls++;
      if (calls === 1) return new Promise(done => { replies.push(done); });
      return Promise.resolve({ ok: true });
    }));
    const answers = await load();
    const resending = answers.resend();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    delete stored.osm_access_token;
    expect(await answers.save('wiki', 'C', 'dismissed')).toBe(true);
    replies[0]({ ok: true });
    expect(await resending).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(read()).toEqual({
      'wiki/A': { answer: 'confirmed', sent: true },
      'wiki/B': { answer: 'unsure' },
      'wiki/C': { answer: 'dismissed' },
    });
  });

  it('does not start a second resend when fetch calls resend synchronously', async () => {
    stored.osm_access_token = 'x';
    stored.manara_review_answers = JSON.stringify({ 'wiki/Q1': { answer: 'confirmed' } });
    const answers = await load();
    let nested;
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(() => {
      calls++;
      if (calls === 1) nested = answers.resend();
      return Promise.resolve({ ok: true });
    }));
    const first = answers.resend();
    expect(nested).toBe(first);
    expect(await first).toBe(0);
    expect(calls).toBe(1);
    expect(read()['wiki/Q1']).toEqual({ answer: 'confirmed', sent: true });
  });
});

// Answers given in the review tab: { "issue/way/123@4/missing_name": { answer, sent } }.
// Each one is kept in this browser at once and sent to the mapper's account when
// signed in. `sent` marks the ones the server has.

const KEY = 'manara_review_answers';
const URL = '/api/v1/reviews/answers';
let answers = null;
const sending = new Map(); // key -> the request on its way
let resending = null;

function all() {
  if (answers) return answers;
  try {
    answers = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    answers = {};
  }
  return answers;
}

function store() {
  try {
    localStorage.setItem(KEY, JSON.stringify(answers));
  } catch {
    // Private browsing or a full store: the answer still counts until the page closes.
  }
}

async function send(body) {
  try {
    const res = await fetch(URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Manara-CSRF': '1' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return 'ok';
    const status = res.status;
    if (status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 429) return 'skip';
    return 'stop';
  } catch {
    return 'stop';
  }
}

export const signedIn = () => Boolean(localStorage.getItem('osm_access_token'));

export const ReviewAnswers = {
  get(kind, ref) {
    return all()[`${kind}/${ref}`]?.answer;
  },

  /** Resolves to false when the answer should be on the server but isn't. */
  async save(kind, ref, answer) {
    const key = `${kind}/${ref}`;
    const entry = { answer };
    all()[key] = entry;
    store();
    if (!signedIn()) return true;
    // A changed answer waits for the one before it, so the older can never arrive last.
    const earlier = sending.get(key);
    const mine = (async () => {
      await earlier;
      return send({ kind, ref, answer });
    })();
    sending.set(key, mine);
    const result = await mine;
    if (sending.get(key) === mine) sending.delete(key);
    if (result !== 'ok') return false;
    entry.sent = true;
    store();
    return true;
  },

  /** Sends waiting answers, stopping at the first network or server trouble. */
  resend() {
    if (resending) return resending;
    let finish;
    let fail;
    const inner = new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    resending = inner.finally(() => {
      resending = null;
    });
    (async () => {
      const waiting = () => Object.keys(all()).filter(key => !all()[key]?.sent).length;
      if (!signedIn()) return waiting();
      let requests = 0;
      for (const key of Object.keys(all())) {
        if (requests >= 50 || !signedIn()) break;
        let entry = all()[key];
        if (!entry || entry.sent) continue;
        while (sending.has(key)) {
          await sending.get(key);
          entry = all()[key];
          if (!entry || entry.sent) break;
        }
        if (!signedIn()) break;
        if (!entry || entry.sent) continue;
        const slash = key.indexOf('/');
        const kind = slash === -1 ? key : key.slice(0, slash);
        const ref = slash === -1 ? '' : key.slice(slash + 1);
        let release;
        const mine = new Promise(resolve => { release = resolve; });
        sending.set(key, mine);
        let result;
        try {
          const request = send({ kind, ref, answer: entry.answer });
          request.then(release);
          result = await request;
        } finally {
          if (sending.get(key) === mine) sending.delete(key);
        }
        requests++;
        if (result === 'ok') {
          if (all()[key] === entry) {
            entry.sent = true;
            store();
          }
        } else if (result === 'stop') {
          break;
        }
      }
      return waiting();
    })().then(finish, fail);
    return resending;
  },

  /** Brings in answers given on other devices. One not sent from here yet wins. */
  async sync() {
    if (!signedIn()) return;
    try {
      const res = await fetch(URL, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return;
      const mine = all();
      for (const [key, answer] of Object.entries((await res.json()).answers || {})) {
        if (!mine[key] || mine[key].sent) mine[key] = { answer, sent: true };
      }
      store();
    } catch {
      // Offline: carry on with what this browser has.
    }
  },
};

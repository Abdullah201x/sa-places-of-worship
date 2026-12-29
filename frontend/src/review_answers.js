// Answers given in the review tab: { "issue/way/123@4/missing_name": { answer, sent } }.
// Each one is kept in this browser at once and sent to the mapper's account when
// signed in. `sent` marks the ones the server has.

const KEY = 'manara_review_answers';
const URL = '/api/v1/reviews/answers';
let answers = null;
let unsaved = false; // the last write failed, so this page knows more than the browser store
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

// Another tab may have stored answers since this one read them. Take those in before
// changing anything, or the next write would erase them.
function refresh() {
  const mine = all();
  if (unsaved) return mine;
  try {
    for (const [key, entry] of Object.entries(JSON.parse(localStorage.getItem(KEY)) || {})) {
      if (mine[key]?.answer !== entry.answer) mine[key] = entry;
      else if (entry.sent) mine[key].sent = true;
    }
  } catch {
    // Nothing readable in the store: carry on with what this page has.
  }
  return mine;
}

function store() {
  try {
    localStorage.setItem(KEY, JSON.stringify(answers));
    unsaved = false;
  } catch {
    // Private browsing or a full store: the answer still counts until the page closes.
    unsaved = true;
  }
}

function markSent(key, entry) {
  if (refresh()[key] !== entry) return; // answered again since
  entry.sent = true;
  store();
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

export function signedIn() {
  try {
    return Boolean(localStorage.getItem('osm_access_token'));
  } catch {
    return false;
  }
}

export const ReviewAnswers = {
  get(kind, ref) {
    return all()[`${kind}/${ref}`]?.answer;
  },

  /** Resolves to false when the answer should be on the server but isn't. */
  async save(kind, ref, answer) {
    const key = `${kind}/${ref}`;
    const entry = { answer };
    refresh()[key] = entry;
    store();
    if (!signedIn()) return true;
    // A changed answer waits for the one before it, so the older can never arrive last.
    const earlier = sending.get(key);
    const mine = (async () => {
      await earlier;
      if (!signedIn()) return 'stop';
      return send({ kind, ref, answer });
    })();
    sending.set(key, mine);
    const result = await mine;
    if (sending.get(key) === mine) sending.delete(key);
    if (result !== 'ok') return false;
    markSent(key, entry);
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
      for (const key of Object.keys(refresh())) {
        if (requests >= 50 || !signedIn()) break;
        let entry = refresh()[key];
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
          markSent(key, entry);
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
      // A pending answer may finish sending before this older snapshot arrives.
      const before = new Map(Object.entries(refresh()).filter(([, entry]) => entry?.sent));
      const res = await fetch(URL, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return;
      const incoming = (await res.json()).answers || {};
      const mine = refresh();
      for (const [key, answer] of Object.entries(incoming)) {
        if (mine[key] === before.get(key)) mine[key] = { answer, sent: true };
      }
      store();
    } catch {
      // Offline: carry on with what this browser has.
    }
  },
};

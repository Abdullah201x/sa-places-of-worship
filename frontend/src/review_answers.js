// Answers given in the review tab: { "issue/way/123@4/missing_name": { answer, sent } }.
// Each one is kept in this browser at once and sent to the mapper's account when
// signed in. `sent` marks the ones the server has.

const KEY = 'manara_review_answers';
const URL = '/api/v1/reviews/answers';
let answers = null;
const sending = new Map(); // key -> the save on its way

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
    return res.ok;
  } catch {
    return false;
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
    const ok = await mine;
    if (sending.get(key) === mine) sending.delete(key);
    if (!ok) return false;
    entry.sent = true;
    store();
    return true;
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

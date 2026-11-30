// The private GitHub Gist behind the change alerts (js/alerts.js): the token that reaches it, which Gist it is,
// and reading and writing the small JSON files kept in it. The token and the Gist id stay in this browser.
const K = { token: 'tr.gh', gist: 'tr.gist' };
export const ALERT_FILE = 'tahoe-trip-alerts.json';
// The Gist was first made for a packing checklist the page no longer has. One made back then is still
// recognised by that file, which is left in it untouched.
const OLD_FILE = 'tahoe-run-checklist.json';
const API = 'https://api.github.com';
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let status = ls.get(K.token) ? 'busy' : 'off';
let lastError = ''; // why the last sync failed: 'GitHub 401', or the browser's network error text
let onChange = () => {};

const setStatus = (s) => { status = s; onChange(); };

export const account = {
  subscribe(fn) { onChange = fn; },
  status: () => status,
  hasToken: () => !!ls.get(K.token),
  error: () => lastError,
  async connect(token) { ls.set(K.token, token.trim()); ls.set(K.gist, null); return sync(); },
  disconnect() { ls.set(K.token, null); ls.set(K.gist, null); setStatus('off'); },
  sync,
};

// The JSON files kept in the Gist (the trip-alert plan). Needs the token; creates the Gist if needed.
export const gist = {
  id: () => ls.get(K.gist),
  async ensure() { if (!ls.get(K.gist)) await sync(); const id = ls.get(K.gist); if (!id) throw new Error('no gist'); return id; },
  async read(name) {
    const g = await gh(`/gists/${await gist.ensure()}`);
    try { return JSON.parse(g.files[name]?.content || 'null'); } catch { return null; }
  },
  async write(name, obj) {
    await gh(`/gists/${await gist.ensure()}`, { method: 'PATCH', body: JSON.stringify({ files: { [name]: { content: JSON.stringify(obj, null, 1) } } }) });
  },
};

async function gh(path, opts = {}) {
  const r = await fetch(API + path, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${ls.get(K.token)}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return r.json();
}

// Checks that the token works and settles which Gist to use: the one remembered, else one of the account's
// that already holds the alerts (set up on another device), else a new one.
async function sync() {
  if (!ls.get(K.token)) return setStatus('off');
  setStatus('busy');
  try {
    let id = ls.get(K.gist);
    if (id) await gh(`/gists/${id}`);
    else {
      const mine = await gh('/gists?per_page=100');
      id = (mine.find((g) => g.files?.[ALERT_FILE]) || mine.find((g) => g.files?.[OLD_FILE]))?.id
        || (await gh('/gists', { method: 'POST', body: JSON.stringify({ description: 'Tahoe Trip Planner', public: false, files: { [ALERT_FILE]: { content: 'null' } } }) })).id;
    }
    ls.set(K.gist, id);
    lastError = '';
    setStatus('ok');
  } catch (e) {
    console.warn('sync', e);
    lastError = String(e.message || e).slice(0, 80);
    setStatus('err');
  }
}

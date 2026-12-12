// Everything on the phone lives in localStorage, saved on every change.
import { GitHubAPI, MockGitHub, GitHubError } from './github.js';
import { logPath } from './plan.js';

const K = {
  settings: 'st.settings',
  program: 'st.program',
  current: 'st.current',
  logs: 'st.logs',
  override: 'st.override',
  sync: 'st.sync',
};

const read = (k, fallback) => {
  try {
    const v = localStorage.getItem(k);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};
const write = (k, v) => (v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)));

export const DEFAULT_SETTINGS = {
  token: '',
  repo: '', // owner/name of the private training repo
  branch: 'main',
  rest: 90,
  restInPairs: false,
  sound: true,
  wakeLock: true,
  mock: false,
};

export const store = {
  settings: () => ({ ...DEFAULT_SETTINGS, ...read(K.settings, {}) }),
  saveSettings: (s) => write(K.settings, s),
  program: () => read(K.program, null), // {sha, data, fetched}
  saveProgram: (p) => write(K.program, p),
  current: () => read(K.current, null), // {log, cursor, rest, draft}
  saveCurrent: (c) => write(K.current, c),
  logs: () => read(K.logs, []), // finished logs; each may carry _meta {uploaded, path, sha, error}
  saveLogs: (l) => write(K.logs, l),
  override: () => read(K.override, {}),
  saveOverride: (o) => write(K.override, o),
  sync: () => read(K.sync, {}),
  saveSync: (s) => write(K.sync, s),
};

export function mockForced() {
  return new URLSearchParams(location.search).has('mock');
}

export function api() {
  const s = store.settings();
  if (s.mock || mockForced()) return new MockGitHub();
  if (!s.token || !s.repo.includes('/')) return null;
  return new GitHubAPI({ token: s.token.trim(), repo: s.repo.trim(), branch: s.branch.trim() || 'main' });
}

function noteSync(patch) {
  store.saveSync({ ...store.sync(), ...patch });
}

export async function refreshProgram() {
  const gh = api();
  if (!gh) return false;
  const f = await gh.get('strength/program.json');
  if (!f) throw new GitHubError('http', 'strength/program.json not found in the repo');
  const cached = store.program();
  if (cached && cached.sha === f.sha) {
    store.saveProgram({ ...cached, fetched: new Date().toISOString() });
    return false;
  }
  store.saveProgram({ sha: f.sha, data: JSON.parse(f.text), fetched: new Date().toISOString() });
  return true;
}

/** Pull logs saved from elsewhere (or before a reinstall) so "Last:" stays right. */
export async function pullLogs() {
  const gh = api();
  if (!gh) return 0;
  const files = (await gh.list('strength/log')).filter((f) => f.name.endsWith('.json'));
  const logs = store.logs();
  const known = new Set(logs.map((l) => l._meta && l._meta.path).filter(Boolean));
  let added = 0;
  for (const f of files) {
    if (known.has(f.path)) continue;
    const got = await gh.get(f.path);
    if (!got) continue;
    let log;
    try {
      log = JSON.parse(got.text);
    } catch {
      continue;
    }
    const mine = logs.find((l) => l.id === log.id);
    if (mine) {
      mine._meta = { ...mine._meta, path: f.path, sha: got.sha, uploaded: true };
    } else {
      log._meta = { uploaded: true, path: f.path, sha: got.sha };
      logs.push(log);
      added++;
    }
  }
  store.saveLogs(logs);
  return added;
}

export function serialise(log) {
  const { _meta, ...clean } = log;
  return JSON.stringify(clean, null, 2) + '\n';
}

async function uploadOne(gh, log) {
  const text = serialise(log);
  const msg = `Log strength: ${log.session_name} ${log.version}, week ${log.week}${log.recovery ? ' (recovery)' : ''}, ${log.date}`;
  if (log._meta && log._meta.path) {
    const cur = await gh.get(log._meta.path);
    const r = await gh.put(log._meta.path, text, msg, cur ? cur.sha : undefined);
    return { path: log._meta.path, sha: r.sha };
  }
  for (let n = 1; n < 10; n++) {
    const path = logPath(log, n);
    const cur = await gh.get(path);
    if (cur) {
      let same = false;
      try { same = JSON.parse(cur.text).id === log.id; } catch { /* not ours */ }
      if (!same) continue; // another session on the same day: use -2, -3, ...
      const r = await gh.put(path, text, msg, cur.sha);
      return { path, sha: r.sha };
    }
    const r = await gh.put(path, text, msg);
    return { path, sha: r.sha };
  }
  throw new GitHubError('http', 'Too many sessions with the same name today');
}

let uploading = null;

/** Upload every finished log not yet on GitHub. Safe to call often. */
export function uploadPending() {
  if (uploading) return uploading;
  uploading = (async () => {
    const gh = api();
    if (!gh) return { uploaded: 0, pending: pendingCount(), error: 'No token yet: add one in Settings' };
    let uploaded = 0, error = null;
    for (const log of store.logs().filter((l) => !(l._meta && l._meta.uploaded))) {
      try {
        const { path, sha } = await uploadOne(gh, log);
        const logs = store.logs();
        const l = logs.find((x) => x.id === log.id);
        if (l) l._meta = { ...l._meta, uploaded: true, path, sha, error: null };
        store.saveLogs(logs);
        uploaded++;
      } catch (e) {
        error = e.message;
        const logs = store.logs();
        const l = logs.find((x) => x.id === log.id);
        if (l) l._meta = { ...l._meta, uploaded: false, error: e.message };
        store.saveLogs(logs);
        if (e.kind === 'network' || e.kind === 'auth') break;
      }
    }
    noteSync(error ? { lastError: error, lastTry: new Date().toISOString() }
      : { lastError: null, lastOk: new Date().toISOString() });
    return { uploaded, pending: pendingCount(), error };
  })().finally(() => { uploading = null; });
  return uploading;
}

export function pendingCount() {
  return store.logs().filter((l) => !(l._meta && l._meta.uploaded)).length;
}

export async function testConnection() {
  const gh = api();
  if (!gh) throw new GitHubError('auth', 'Add a token and the repo (owner/name) first');
  const f = await gh.get('strength/program.json');
  if (!f) throw new GitHubError('http', 'Connected, but strength/program.json is missing');
  return `Connected to ${gh.repo} (${gh.branch})`;
}

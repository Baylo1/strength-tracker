// Everything on the phone lives in localStorage, saved on every change.
// GitHub is optional: without it, sessions stay on the phone and can be exported.
import { GitHubAPI, MockGitHub, GitHubError } from './github.js';
import { logPath, validateProgram, normaliseLog } from './plan.js';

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
  // where the data lives (all optional; set once in Settings)
  owner: '',
  repo: '',
  branch: 'main',
  programPath: 'strength/program.json',
  logDir: 'strength/log/',
  token: '',
  // session preferences
  rest: 90,
  restInPairs: false,
  sound: true,
  wakeLock: true,
  mock: false,
};

export const store = {
  settings: () => ({ ...DEFAULT_SETTINGS, ...read(K.settings, {}) }),
  saveSettings: (s) => write(K.settings, s),
  program: () => read(K.program, null), // {sha, data, fetched, source: 'github' | 'file' | 'mock', name}
  saveProgram: (p) => write(K.program, p),
  current: () => {
    const c = read(K.current, null); // {log, cursor, rest, draft}
    if (c) normaliseLog(c.log);
    return c;
  },
  saveCurrent: (c) => write(K.current, c),
  logs: () => read(K.logs, []).map(normaliseLog), // finished logs; each may carry _meta {uploaded, path, sha, error}
  saveLogs: (l) => write(K.logs, l),
  override: () => read(K.override, {}),
  saveOverride: (o) => write(K.override, o),
  sync: () => read(K.sync, {}), // {lastOk, lastError, authError}
  saveSync: (s) => write(K.sync, s),
};

export function mockForced() {
  return new URLSearchParams(location.search).has('mock');
}

const clean = (p) => p.trim().replace(/^\/+/, '');

/** Is a GitHub repo (or the mock) set up? */
export function githubConfigured(s = store.settings()) {
  return Boolean(s.mock || mockForced() || (s.token.trim() && s.owner.trim() && s.repo.trim()));
}

export function paths(s = store.settings()) {
  return {
    program: clean(s.programPath || DEFAULT_SETTINGS.programPath),
    logDir: clean(s.logDir || DEFAULT_SETTINGS.logDir).replace(/\/+$/, ''),
  };
}

export function api() {
  const s = store.settings();
  if (s.mock || mockForced()) return new MockGitHub({ programPath: paths(s).program });
  if (!githubConfigured(s)) return null;
  return new GitHubAPI({ token: s.token.trim(), owner: s.owner.trim(), repo: s.repo.trim(), branch: s.branch.trim() || 'main' });
}

function noteSync(patch) {
  store.saveSync({ ...store.sync(), ...patch });
}

/** Parse and check a program; throws with the list of problems. */
export function parseProgram(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new GitHubError('program', `The program file is not valid JSON: ${e.message}`);
  }
  const errs = validateProgram(data);
  if (errs.length) {
    const e = new GitHubError('program', `The program file has ${errs.length} problem${errs.length > 1 ? 's' : ''}: ${errs.slice(0, 3).join('; ')}${errs.length > 3 ? '; …' : ''}`);
    e.problems = errs;
    throw e;
  }
  return data;
}

/** A program chosen from Files: used when no GitHub repo is set up. */
export function importProgram(text, name) {
  const data = parseProgram(text);
  store.saveProgram({ sha: null, data, fetched: new Date().toISOString(), source: 'file', name });
  return data;
}

export async function refreshProgram() {
  const gh = api();
  if (!gh) return false;
  const path = paths().program;
  const f = await gh.get(path);
  if (!f) throw new GitHubError('http', `${path} not found in ${gh.repo}`);
  const cached = store.program();
  const source = gh instanceof MockGitHub ? 'mock' : 'github';
  if (cached && cached.sha === f.sha && cached.source === source) {
    store.saveProgram({ ...cached, fetched: new Date().toISOString() });
    return false;
  }
  store.saveProgram({ sha: f.sha, data: parseProgram(f.text), fetched: new Date().toISOString(), source, name: path });
  return true;
}

/** Pull logs saved from elsewhere (or before a reinstall) so "Last:" stays right. */
export async function pullLogs() {
  const gh = api();
  if (!gh) return 0;
  const files = (await gh.list(paths().logDir)).filter((f) => f.name.endsWith('.json'));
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
    if (!log || !log.id || !Array.isArray(log.exercises)) continue;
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
  const { _meta, ...rest } = log;
  return JSON.stringify(rest, null, 2) + '\n';
}

async function uploadOne(gh, log) {
  const text = serialise(log);
  const msg = `Log strength: ${log.session_name} ${log.version}, week ${log.week}${log.recovery ? ' (recovery)' : ''}, ${log.date}`;
  if (log._meta && log._meta.path) {
    const cur = await gh.get(log._meta.path);
    const r = await gh.put(log._meta.path, text, msg, cur ? cur.sha : undefined);
    return { path: log._meta.path, sha: r.sha };
  }
  const dir = paths().logDir;
  for (let n = 1; n < 10; n++) {
    const path = logPath(log, n, dir);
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
    if (!gh) return { uploaded: 0, pending: pendingCount(), error: null };
    let uploaded = 0, error = null, auth = false;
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
        auth = e.kind === 'auth';
        const logs = store.logs();
        const l = logs.find((x) => x.id === log.id);
        if (l) l._meta = { ...l._meta, uploaded: false, error: e.message };
        store.saveLogs(logs);
        if (e.kind === 'network' || e.kind === 'auth') break;
      }
    }
    noteSync(error ? { lastError: error, authError: auth ? error : null, lastTry: new Date().toISOString() }
      : { lastError: null, authError: null, lastOk: new Date().toISOString() });
    return { uploaded, pending: pendingCount(), error };
  })().finally(() => { uploading = null; });
  return uploading;
}

export function noteAuthError(e) {
  noteSync({ authError: e && e.kind === 'auth' ? e.message : null });
}

export function pendingCount() {
  return store.logs().filter((l) => !(l._meta && l._meta.uploaded)).length;
}

/** Step-by-step check of the GitHub settings: repo access, program file, log folder. */
export async function testConnection() {
  const gh = api();
  if (!gh) throw new GitHubError('auth', 'Fill in the owner, repo name and token first');
  const lines = [];
  const info = await gh.repoInfo();
  lines.push(`✓ Can see ${gh.repo}${info.private === false ? ' (a public repo: your logs would be public)' : ''}`);
  if (info.canPush === false) throw new GitHubError('auth', `The token can read ${gh.repo} but not write to it: give it Contents read and write.`);
  const p = paths();
  const f = await gh.get(p.program);
  if (!f) throw new GitHubError('http', `${lines.join('\n')}\n✕ No program file at ${p.program} on branch ${gh.branch}`);
  parseProgram(f.text);
  lines.push(`✓ Program file ${p.program} is valid`);
  const logs = await gh.list(p.logDir);
  lines.push(logs.length ? `✓ ${logs.length} file(s) in ${p.logDir}/` : `✓ ${p.logDir}/ will be created on the first upload`);
  noteAuthError(null);
  return lines.join('\n');
}

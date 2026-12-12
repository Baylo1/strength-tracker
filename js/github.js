// GitHub contents API, and a mock with the same interface for local testing.
//   get(path)  -> {sha, text} | null when the file does not exist
//   list(dir)  -> [{name, path, sha}] ([] when the folder does not exist)
//   put(path, text, message, sha?) -> {sha}
// Errors: GitHubError with .kind = 'auth' | 'network' | 'conflict' | 'http'.

export class GitHubError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toBase64(text) {
  let bin = '';
  for (const b of enc.encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function fromBase64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return dec.decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

export class GitHubAPI {
  constructor({ token, repo, branch = 'main' }) {
    this.token = token;
    this.repo = repo;
    this.branch = branch;
  }

  async request(method, path, body) {
    let res;
    try {
      res = await fetch(`https://api.github.com/repos/${this.repo}/contents/${encPath(path)}` +
        (method === 'GET' ? `?ref=${encodeURIComponent(this.branch)}` : ''), {
        method,
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new GitHubError('network', 'Offline or GitHub unreachable');
    }
    if (res.status === 404 && method === 'GET') return null;
    if (res.status === 401) throw new GitHubError('auth', 'Token rejected (401): check it in Settings', 401);
    if (res.status === 403) throw new GitHubError('auth', 'No access (403): the token needs Contents read/write on this repo', 403);
    if (res.status === 404) throw new GitHubError('auth', 'Repo not found (404): check the repo name and token access', 404);
    if (res.status === 409 || res.status === 422) throw new GitHubError('conflict', `GitHub refused the write (${res.status})`, res.status);
    if (!res.ok) throw new GitHubError('http', `GitHub error ${res.status}`, res.status);
    return res.json();
  }

  async get(path) {
    const j = await this.request('GET', path);
    if (!j) return null;
    if (Array.isArray(j)) throw new GitHubError('http', `${path} is a folder`);
    return { sha: j.sha, text: fromBase64(j.content) };
  }

  async list(dir) {
    const j = await this.request('GET', dir);
    if (!j) return [];
    return j.filter((f) => f.type === 'file').map(({ name, path, sha }) => ({ name, path, sha }));
  }

  async put(path, text, message, sha) {
    const j = await this.request('PUT', path, {
      message, content: toBase64(text), branch: this.branch, ...(sha ? { sha } : {}),
    });
    return { sha: j.content.sha };
  }
}

// Mock: files live in localStorage under st.mock.files; program.json is seeded from
// mock-data/program.json (kept out of git). Set localStorage 'st.mock.offline' = '1'
// to simulate having no connection.
const MOCK_KEY = 'st.mock.files';

export class MockGitHub {
  constructor() {
    this.repo = 'mock/training';
    this.branch = 'main';
  }

  files() {
    return JSON.parse(localStorage.getItem(MOCK_KEY) || '{}');
  }

  save(files) {
    localStorage.setItem(MOCK_KEY, JSON.stringify(files));
  }

  async gate() {
    await new Promise((r) => setTimeout(r, 120));
    if (localStorage.getItem('st.mock.offline') === '1' || !navigator.onLine)
      throw new GitHubError('network', 'Offline (mock)');
  }

  async seed() {
    const files = this.files();
    if (files['strength/program.json']) return;
    const res = await fetch('mock-data/program.json', { cache: 'no-store' });
    if (!res.ok) throw new GitHubError('http', 'Mock: put a program.json in mock-data/');
    files['strength/program.json'] = { sha: 'seed', text: await res.text() };
    this.save(files);
  }

  async get(path) {
    await this.gate();
    if (path === 'strength/program.json') await this.seed();
    const f = this.files()[path];
    return f ? { ...f } : null;
  }

  async list(dir) {
    await this.gate();
    const prefix = dir.replace(/\/$/, '') + '/';
    return Object.entries(this.files())
      .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
      .map(([path, f]) => ({ name: path.slice(prefix.length), path, sha: f.sha }));
  }

  async put(path, text, message, sha) {
    await this.gate();
    const files = this.files();
    const cur = files[path];
    if (cur && cur.sha !== sha) throw new GitHubError('conflict', 'Mock: sha mismatch', 409);
    if (!cur && sha) throw new GitHubError('conflict', 'Mock: no such file', 422);
    const newSha = Math.random().toString(16).slice(2, 12);
    files[path] = { sha: newSha, text, message };
    this.save(files);
    return { sha: newSha };
  }
}

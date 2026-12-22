// Shared helpers for team.mjs (CLI) and guard.mjs (hooks). Node built-ins only, no agent-host specifics
// (those live in hosts.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN_ROOT = path.resolve(SCRIPTS_DIR, '..');
export const TEAM_BIN = path.join(SCRIPTS_DIR, 'team.mjs');
export const CONTRACT_PATH = path.join(PLUGIN_ROOT, 'skills', 'lead', 'CONTRACT.md');

export const ROLES = ['architect', 'dev', 'qa', 'designer', 'reviewer', 'security'];
export const READONLY_ROLES = ['architect', 'reviewer', 'security'];

// ---------- small fs helpers ----------
export function readJSON(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
export function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
export function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
export function today() { return new Date().toISOString().slice(0, 10); }
export function nowIso() { return new Date().toISOString(); }

// ---------- locations ----------
// Per-machine state lives in ~/.ai-agents-team/ so it does not depend on any one agent host.
export function home() { return process.env.TEAM_TEST_HOME || os.homedir(); }
export function userDir() { return path.join(home(), '.ai-agents-team'); }
export function stateDir() { return path.join(userDir(), 'state'); }
export function teamHomeFile() { return path.join(userDir(), 'home.json'); }
const legacyHomeFile = () => path.join(home(), '.claude', 'team-home.json'); // before the rename
export function loadHome() { return readJSON(teamHomeFile()) || readJSON(legacyHomeFile()) || {}; }
export function saveHome(patch) { writeJSON(teamHomeFile(), { ...loadHome(), ...patch }); }

/** Folder holding the shared knowledge/ (RULES.md, DECISIONS.md). */
export function knowledgeDir() {
  if (process.env.TEAM_KNOWLEDGE) return process.env.TEAM_KNOWLEDGE;
  const cfg = loadHome();
  if (cfg?.knowledge && isDir(cfg.knowledge)) return cfg.knowledge;
  // dev mode: running from the source repo (<repo>/plugins/team/scripts)
  const repoGuess = path.resolve(PLUGIN_ROOT, '..', '..', 'knowledge');
  if (isDir(repoGuess)) return repoGuess;
  return null;
}

/**
 * Is the shared knowledge loadable on this machine? Without it the team silently runs with no rules
 * and no global decisions, so every entry point warns. { ok, dir, problem }
 */
export function knowledgeHome() {
  const dir = knowledgeDir();
  if (dir && exists(path.join(dir, 'RULES.md'))) return { ok: true, dir, problem: null };
  const saved = loadHome().knowledge;
  const problem = dir ? `${dir} has no RULES.md (drive not mounted, or the repo moved?)`
    : saved ? `saved path ${saved} not found (drive not mounted, or the repo moved?)`
      : 'no knowledge home set on this machine';
  return { ok: false, dir, problem };
}
export function knowledgeFix(teamBin) {
  return `git clone the ai-agents-team repo (or mount it), then: node "${teamBin}" setup --home <repo>/knowledge`;
}

/**
 * Project root = nearest ancestor with .team/, else nearest with .git, else start.
 * Inside a run's worktree (`<root>/.team/worktrees/<run>/…`) it is still the main checkout `<root>`: runs,
 * config and ledgers live there, even when the branch carries its own committed `.team/`.
 */
export function findProjectRoot(start) {
  const begin = path.resolve(start || process.cwd());
  const wt = /^(.*?)[/\\]\.team[/\\]worktrees[/\\][^/\\]+(?:[/\\]|$)/.exec(begin);
  if (wt && isDir(path.join(wt[1], '.team'))) return wt[1];
  let dir = begin;
  let gitRoot = null;
  for (;;) {
    if (isDir(path.join(dir, '.team')) && dir !== home()) return dir;
    if (!gitRoot && exists(path.join(dir, '.git'))) gitRoot = dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return gitRoot || begin;
}
export function teamDir(root) { return path.join(root, '.team'); }
export function hasTeam(root) { return isDir(teamDir(root)); }
/** Where each run's git worktree lives: `<root>/.team/worktrees/<run id>` (kept out of git by .git/info/exclude). */
export function worktreesDir(root) { return path.join(teamDir(root), 'worktrees'); }

// ---------- project config ----------
export const DEFAULT_CONFIG = {
  version: 1,
  approval: 'plan', // plan | auto | phase
  language: { user: 'vi', agents: 'en' },
  commands: { install: '', dev: '', build: '', test: '', lint: '', typecheck: '' },
  protected_paths: [], // [{ glob, why, fix_via }]
  stack: null, // { name: flutter|js|rust|python|other, dir, … } written by init (lib/stacks.mjs); null = detect on the fly
  lanes: {
    qa: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/test/**', '**/tests/**', '**/e2e/**',
      '**/integration_test/**', '**/test_driver/**', '**/*_test.*', '**/test_*.py'],
    designer: [],
  },
  secret_globs: [],
  outward_commands: [], // extra regex strings that need an approval token
  workers: {}, // role|"default" → host CLI that runs it (claude | gemini | codex); empty = the manager's own host
  // each run works in its own git worktree + branch, and `team.mjs ship` opens a PR to the base (DEC-G-038, DEC-G-039)
  git: {
    worktree: true, // false = the team works in the main checkout, uncommitted (the old way)
    base: '', // branch the run starts from and the PR targets; '' = the branch the main checkout is on at `start`
    remote: 'origin',
    auto_pr: true, // ship pushes the run's branch and opens the PR without asking again; false = needs `approve push`
    copy: [], // git-ignored local files the build needs (e.g. ".env"), copied into each new worktree, never read
  },
  graph: 'auto', // code graph (lib/graph.mjs): 'auto' = on for JS/TS projects when graphify is installed; false = off
  report: { category: '', name: '' }, // Daily Report label "(category) [name]" (lib/report.mjs, DEC-G-042); '' = App / the app's display name from its config files, else the folder name (DEC-G-044)
  notes: '',
};
export function loadConfig(root) {
  const user = readJSON(path.join(teamDir(root), 'config.json'), {});
  return {
    ...DEFAULT_CONFIG, ...user,
    commands: { ...DEFAULT_CONFIG.commands, ...(user.commands || {}) },
    lanes: { ...DEFAULT_CONFIG.lanes, ...(user.lanes || {}) },
    language: { ...DEFAULT_CONFIG.language, ...(user.language || {}) },
    workers: { ...DEFAULT_CONFIG.workers, ...(user.workers || {}) },
    git: { ...DEFAULT_CONFIG.git, ...(user.git || {}) },
    stack: typeof user.stack === 'string' ? { name: user.stack, dir: '' } : (user.stack || null),
  };
}

// ---------- worker briefs (guard G10 and `team.mjs worker` share this) ----------
export const BRIEF_KEYS = ['TASK', 'RUN', 'TEAM', 'INPUTS', 'LIMITS', 'ACCEPT'];
/** First problem with a manager→worker brief, or null when it may be dispatched. */
export function briefProblem(brief, role, cfg, st) {
  const text = String(brief || '');
  const missing = BRIEF_KEYS.filter((k) => !new RegExp(`^${k}:`, 'm').test(text));
  if (missing.length) return `Brief is missing ${missing.map((k) => k + ':').join(' ')}. A brief must be self-contained (the worker sees nothing else). Template: \`node "${TEAM_BIN}" brief-template ${role}\`.`;
  const lines = text.split('\n').filter((l) => l.trim()).length;
  if (lines > 40) return `Brief has ${lines} lines (max 40). Pass paths and ids, not file contents.`;
  if (role === 'dev' && ['plan', 'phase'].includes(cfg.approval) && !st?.plan_approved) {
    return `Plan not approved yet (approval mode "${cfg.approval}"). Show the plan to the user, and after their yes run \`node "${TEAM_BIN}" approve plan --quote "<their words>"\`.`;
  }
  return null;
}

/** YAML-ish frontmatter of an agent/skill .md file → { key: value }. */
export function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split('\n')) { const kv = /^([A-Za-z-]+):\s*(.*)$/.exec(line); if (kv) fm[kv[1]] = kv[2].trim(); }
  return fm;
}
export function stripFrontmatter(text) { return String(text).replace(/^---\n[\s\S]*?\n---\n?/, ''); }

// ---------- runs ----------
// Many runs can be active in one project at the same time: one per manager session (a chat, a terminal), each in
// its own git worktree. A session is bound to its run in ~/.ai-agents-team/state/sessions/<session id>.json; the
// session's subagents share its id, CLI workers carry TEAM_RUN.
export function runDir(root, id) { return path.join(teamDir(root), 'runs', id); }
export function loadStatus(root, id) { return readJSON(path.join(runDir(root, id), 'status.json'), null); }
export function saveStatus(root, id, st) { writeJSON(path.join(runDir(root, id), 'status.json'), st); }

export const sessionFile = (sid) => path.join(stateDir(), 'sessions', `${String(sid).replace(/[^\w.-]/g, '_')}.json`);
/** This session's id as its shell sees it: Claude Code sets CLAUDE_CODE_SESSION_ID (the id its hooks get). */
export function envSessionId(env = process.env) {
  return env.TEAM_SESSION || env.CLAUDE_CODE_SESSION_ID || null;
}
/** Tie a session to the run it manages (run = null: to none). Keeps the rest of the record (manager mark). */
export function bindSession(sid, root, run) {
  if (!sid || !root) return;
  const old = readJSON(sessionFile(sid)) || {};
  writeJSON(sessionFile(sid), { ...(old.root === root ? old : {}), root, run: run || null, via: old.via || 'team.mjs', marked_at: nowIso() });
}
/** Runs of this project that have not ended, oldest first. */
export function activeRuns(root) {
  let names = [];
  try { names = fs.readdirSync(path.join(teamDir(root), 'runs')); } catch { return []; }
  return names.filter((n) => { const st = loadStatus(root, n); return st && !st.ended; }).sort();
}
const defaultHint = () => ({ sid: envSessionId(), cwd: process.cwd(), env: process.env });
/**
 * Which run a caller works on: an explicit id (--run-id), TEAM_RUN (CLI workers), the session's binding
 * (a manager session and its subagents), a cwd inside a run's worktree, else the only active run.
 * → { id, why } | { id: null, active: [ids], missing?: id }
 */
export function resolveRun(root, hint = defaultHint()) {
  const { run, sid, cwd, env = {} } = hint;
  const has = (id) => !!id && !!loadStatus(root, id);
  if (run) return has(run) ? { id: run, why: 'explicit' } : { id: null, missing: run, active: activeRuns(root) };
  if (env.TEAM_RUN && has(path.basename(env.TEAM_RUN))) return { id: path.basename(env.TEAM_RUN), why: 'TEAM_RUN' };
  const s = sid ? readJSON(sessionFile(sid)) : null;
  if (s?.run && s.root === root && has(s.run)) return { id: s.run, why: 'session' }; // may have ended: never another session's run
  const m = cwd ? /[/\\]\.team[/\\]worktrees[/\\]([^/\\]+)/.exec(cwd) : null;
  if (m && has(m[1])) return { id: m[1], why: 'cwd' };
  const active = activeRuns(root);
  return active.length === 1 ? { id: active[0], why: 'only active run' } : { id: null, active };
}
export function currentRunId(root, hint) { return hasTeam(root) ? resolveRun(root, hint).id : null; }

/** Folder of the caller's run when it is active (not ended), or null. */
export function activeRunDir(root, hint) {
  if (!root || !hasTeam(root)) return null;
  const id = currentRunId(root, hint);
  const st = id ? loadStatus(root, id) : null;
  return st && !st.ended ? runDir(root, id) : null;
}
/** The caller's active run's git worktree (absolute path), or null when the run works in the main checkout. */
export function runWorktree(root, hint) {
  const dir = activeRunDir(root, hint);
  const p = dir ? readJSON(path.join(dir, 'status.json'), {})?.worktree?.path : null;
  return p && isDir(p) ? p : null;
}

// ---------- worker records: RUN/workers/<key>.json ----------
// One file per worker, written by `team.mjs worker` (CLI workers) or by the hooks (Claude subagents:
// PostToolUse on Agent = started, SubagentStop = its §R reply). One file each, so parallel workers never race.
export const workersDir = (dir) => path.join(dir, 'workers');
export const keySlug = (k) => String(k).replace(/[^\w.-]+/g, '-');
export function workerMetas(dir) {
  const wd = workersDir(dir);
  let names = [];
  try { names = fs.readdirSync(wd).filter((n) => n.endsWith('.json')).sort(); } catch { return []; }
  return names.map((n) => ({ file: path.join(wd, n), ...readJSON(path.join(wd, n), {}) })).filter((m) => m.key);
}
/** The §R block: from the last "STATUS: …" line to the end. */
export function extractReply(text) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*STATUS:\s*(ok|warn|fail|blocked)\b/.test(lines[i])) return lines.slice(i).join('\n').replace(/\n?```\s*$/, '').trim();
  }
  return null;
}
/** STATUS, NEXT and SUMMARY of a §R block. */
export function replyFields(reply) {
  const r = String(reply || '');
  const field = (k) => (new RegExp(`^\\s*${k}:\\s*(.*)$`, 'm').exec(r)?.[1] || '').trim().slice(0, 200);
  return { status: /^\s*STATUS:\s*(ok|warn|fail|blocked)\b/m.exec(r)?.[1] || null, next: field('NEXT'), summary: field('SUMMARY') };
}
/** Readable key for a dispatched worker: role + subtask (S2) or MODE, e.g. dev:S2, reviewer:review. */
export function workerKeyBase(role, brief) {
  const text = String(brief || '');
  const where = text.split('\n').filter((l) => /^(TASK|INPUTS):/.test(l)).join(' ');
  const sub = /(?:^|[^\w])(S\d+)\b/.exec(where)?.[1];
  const mode = /\bMODE:\s*([a-z][\w-]*)/.exec(text)?.[1];
  return `${role}:${sub || mode || 'run'}`;
}
/** Record a Claude subagent as started (idempotent per agentId). Returns its record. */
export function recordWorkerStart(dir, { role, brief, agentId, host = 'claude', extra = {} }) {
  const metas = workerMetas(dir);
  const known = agentId && metas.find((m) => m.agentId === agentId);
  if (known) return known;
  const wd = workersDir(dir);
  fs.mkdirSync(wd, { recursive: true });
  const base = workerKeyBase(role, brief);
  for (let n = 1; n < 100; n++) {
    const key = n === 1 ? base : `${base}#${n}`;
    const file = path.join(wd, `${keySlug(key)}.json`);
    const meta = { key, role, host, native: true, agentId: agentId || null, started: nowIso(), status: 'running', rounds: 1, ...extra };
    try {
      fs.writeFileSync(file, JSON.stringify(meta, null, 2) + '\n', { flag: 'wx' }); // exclusive: parallel dispatches never clobber
      return { file, ...meta };
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return null;
}
/** Record a worker's final reply (its §R block, or no-reply). Called again after each SendMessage round. */
export function recordWorkerReply(meta, text, extra = {}) {
  const f = replyFields(extractReply(text));
  const { file, ...rest } = meta;
  writeJSON(file, { ...rest, ...extra, status: 'done', result: f.status || 'no-reply', next: f.next, summary: f.summary, ended: nowIso() });
}
/** A worker that finished gets more work through SendMessage (same context): mark it running again. */
export function recordWorkerResume(meta) {
  const { file, ...rest } = meta;
  writeJSON(file, { ...rest, status: 'running', rounds: (rest.rounds || 1) + 1, resumed: nowIso() });
}

// ---------- globs ----------
/** Minimal glob → RegExp: **, *, ?, {a,b}. Matched against POSIX relative paths. */
export function globToRegex(glob) {
  let g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const slash = g[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = g.indexOf('}', i);
      if (end > i) { re += '(?:' + g.slice(i + 1, end).split(',').map(escapeRe).join('|') + ')'; i = end; }
      else re += '\\{';
    } else re += escapeRe(c);
  }
  // a glob naming a directory also covers what is inside it
  return new RegExp('^' + re + '(?:/.*)?$');
}
export function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); }
export function matchAny(rel, globs) { return globs.some((g) => globToRegex(g).test(rel)); }

/** Path relative to root in POSIX form, or null if outside root. */
export function relToRoot(root, abs) {
  const rel = path.relative(root, abs);
  if (!rel) return '';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}
export function isUnder(abs, dir) {
  const rel = path.relative(dir, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
export function tmpDirs() {
  const list = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', os.tmpdir()];
  if (process.env.TMPDIR) list.push(process.env.TMPDIR);
  return [...new Set(list.map((p) => path.resolve(p)))];
}
export function isTmp(abs) { return tmpDirs().some((d) => isUnder(abs, d)); }

// ---------- secrets ----------
const SECRET_FILE_RES = [
  /(^|\/)\.env$/, /(^|\/)\.env\.(?!example$|sample$|template$|dist$|defaults$)[^/]+$/,
  /\.(jks|keystore|p12|pfx|pem|p8|mobileprovision)$/i, /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  /(^|\/)(key|keystore|signing)\.properties$/i, // Android signing passwords (Flutter: android/key.properties)
  /(^|\/)credentials[^/]*\.json$/i, /(^|\/)service[-_]?account[^/]*\.json$/i,
  /(^|\/)secrets?\.(json|ya?ml|env|txt)$/i, /(^|\/)\.netrc$/, /(^|\/)\.pgpass$/,
];
export function isSecretPath(p, extraGlobs = []) {
  const posix = p.replace(/\\/g, '/');
  if (SECRET_FILE_RES.some((re) => re.test(posix))) return true;
  return extraGlobs.length > 0 && matchAny(posix.replace(/^\/+/, ''), extraGlobs);
}
const SECRET_VALUE_RES = [
  /AKIA[0-9A-Z]{16}/, /\bsk-(?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /AIza[0-9A-Za-z_-]{35}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/,
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret)\s*[:=]\s*["']?[^\s"'`]{8,}/i,
];
export function findSecret(text) {
  for (const re of SECRET_VALUE_RES) { const m = re.exec(text || ''); if (m) return m[0]; }
  return null;
}
export function mask(s) { return s.length <= 8 ? '****' : `${s.slice(0, 4)}…${s.slice(-2)}`; }

// ---------- git ----------
const AI_NAMES = 'claude|anthropic|gemini|google ai|codex|chatgpt|openai|gpt-?\\d*|copilot|cursor|antigravity|jules|aider|devin';
/** An AI attribution trailer in a commit message or PR body (DEC-G-001): guard G1 and `team.mjs ship` refuse it. */
export const AI_TRAILER = new RegExp(`(co-authored-by\\s*:|generated (with|by) \\[?(${AI_NAMES})\\b|🤖\\s*generated with|noreply@(anthropic|openai)\\.com)`, 'i');
/** Folders tools rebuild (deps, build output, caches): safe to delete, never committed when untracked. */
export const REGENERABLE = new Set(['node_modules', 'dist', 'build', '.next', '.nuxt', '.turbo', 'coverage', 'target', '.dart_tool',
  'Pods', 'DerivedData', '.gradle', 'out', '.cache', '.parcel-cache', '.expo', '.svelte-kit', '.vite', '__pycache__',
  '.pytest_cache', '.mypy_cache', 'tmp', '.tmp', '.symlinks', 'ephemeral']);

// ---------- markdown ledgers (RULES.md / DECISIONS.md) ----------
export const RULE_HEAD = /^### (R-[A-Z]+-\d+) · roles: ([a-z, ]+)$/;
export const DEC_HEAD = /^### (DEC-[GP]-\d{3}) · (\d{4}-\d{2}-\d{2}) · ([a-z0-9-]+) · scope: (global|project)$/;

/** Parse "### heading" blocks with "**Field:** value" lines. */
export function parseEntries(text, headRe) {
  const lines = text.split('\n');
  const entries = [];
  let cur = null;
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { fence = !fence; return; }
    if (fence) return;
    if (line.startsWith('### ')) {
      const m = headRe.exec(line);
      cur = { line: i + 1, head: line, m, fields: {}, raw: [line] };
      entries.push(cur);
      return;
    }
    if (!cur) return;
    if (/^## /.test(line)) { cur = null; return; }
    cur.raw.push(line);
    const f = /^\*\*([A-Za-z ]+):\*\*\s*(.*)$/.exec(line);
    if (f) cur.fields[f[1].trim().toLowerCase()] = f[2].trim();
  });
  return entries;
}
export function nextId(entries, prefix, pad = 0) {
  let max = 0;
  for (const e of entries) {
    const id = e.m?.[1];
    if (id && id.startsWith(prefix)) max = Math.max(max, Number(id.slice(prefix.length)) || 0);
  }
  const n = String(max + 1);
  return prefix + (pad ? n.padStart(pad, '0') : n);
}

export function ledgerPaths(root) {
  const k = knowledgeDir();
  const t = root && hasTeam(root) ? teamDir(root) : null;
  return {
    globalRules: k ? path.join(k, 'RULES.md') : null,
    globalDecisions: k ? path.join(k, 'DECISIONS.md') : null,
    projectRules: t ? path.join(t, 'RULES.md') : null,
    projectDecisions: t ? path.join(t, 'DECISIONS.md') : null,
  };
}
export function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }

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

/** Project root = nearest ancestor with .team/, else nearest with .git, else start. */
export function findProjectRoot(start) {
  const begin = path.resolve(start || process.cwd());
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

// ---------- project config ----------
export const DEFAULT_CONFIG = {
  version: 1,
  approval: 'plan', // plan | auto | phase
  language: { user: 'vi', agents: 'en' },
  commands: { install: '', dev: '', build: '', test: '', lint: '', typecheck: '' },
  protected_paths: [], // [{ glob, why, fix_via }]
  lanes: {
    qa: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', 'test/**', 'tests/**', 'e2e/**',
      'integration_test/**', '**/*_test.*', '**/test_*.py'],
    designer: [],
  },
  secret_globs: [],
  outward_commands: [], // extra regex strings that need an approval token
  workers: {}, // role|"default" → host CLI that runs it (claude | gemini | codex); empty = the manager's own host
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
export function currentRunId(root) {
  try { return fs.readFileSync(path.join(teamDir(root), 'runs', 'CURRENT'), 'utf8').trim() || null; } catch { return null; }
}
export function runDir(root, id) { return path.join(teamDir(root), 'runs', id); }
export function loadStatus(root, id) { return readJSON(path.join(runDir(root, id), 'status.json'), null); }
export function saveStatus(root, id, st) { writeJSON(path.join(runDir(root, id), 'status.json'), st); }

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

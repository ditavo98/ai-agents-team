#!/usr/bin/env node
// team guard: the mechanical lint rules (G1–G10). Runs as a hook of the agent host.
//   guard.mjs pre            before a tool call (Bash, Read, Grep, Glob, Edit, Write, MultiEdit, NotebookEdit, Agent, Task)
//   guard.mjs post           after a shell call → G9 lockfile warning; after an Agent dispatch → record the worker
//   guard.mjs prompt         user prompt        → mark manager session, correction/stop nudges
//   guard.mjs subagent-stop  Claude SubagentStop → worker reply must end with the §R block; record its STATUS/NEXT
//   --host claude (default) | gemini: input/output dialect, see lib/hosts.mjs
// A worker started by `team.mjs worker` carries its role in TEAM_ROLE (hooks inherit the env).
// Outside a team session only G1 (no AI co-author trailer in commits) applies.
// Any internal error fails OPEN (exit 0) so a guard bug never blocks normal work.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ROLES, READONLY_ROLES, TEAM_BIN, PLUGIN_ROOT, stateDir, knowledgeDir, findProjectRoot, teamDir, hasTeam,
  loadConfig, currentRunId, loadStatus, readJSON, writeJSON, relToRoot, isUnder, isTmp, matchAny,
  isSecretPath, exists, nowIso, briefProblem, activeRunDir, workerMetas, extractReply, recordWorkerStart, recordWorkerReply,
  recordWorkerResume, knowledgeHome, knowledgeFix,
} from './lib/common.mjs';
import { parseCommand, writeTargets, base } from './lib/shell.mjs';
import { pubspecDeps, packageJsonDeps } from './lib/stacks.mjs';
import { normalizeHookInput, denyOutput, contextOutput } from './lib/hosts.mjs';
import { lastContextTokens } from './lib/usage.mjs';

let HOST = 'claude';

const SESSION_TTL_MS = 24 * 3600 * 1000;
const TOKEN_TTL_MS = 4 * 3600 * 1000;

// ---------------------------------------------------------------- io
function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}
class Deny extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const deny = (code, msg) => { throw new Deny(code, msg); };
function emitDeny(d) {
  const o = denyOutput(HOST, `[team guard ${d.code}] ${d.message}`);
  if (o.stdout) process.stdout.write(o.stdout);
  if (o.stderr) process.stderr.write(o.stderr);
  return o.code;
}
const envRole = () => process.env.TEAM_ROLE || null;
function logError(e) {
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    fs.appendFileSync(path.join(stateDir(), 'guard-errors.log'), `${nowIso()} ${e?.stack || e}\n`);
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- sessions
const sessionFile = (sid) => path.join(stateDir(), 'sessions', `${String(sid).replace(/[^\w.-]/g, '_')}.json`);
export function markManager(sid, root, via) {
  if (!sid) return;
  writeJSON(sessionFile(sid), { root, via, marked_at: nowIso() });
}
function unmarkManager(sid) { try { fs.unlinkSync(sessionFile(sid)); } catch { /* ignore */ } }
function managerSession(sid) {
  if (!sid) return null;
  const s = readJSON(sessionFile(sid));
  if (!s) return null;
  if (Date.now() - Date.parse(s.marked_at) > SESSION_TTL_MS) return null;
  return s;
}

export function roleOf(agentType) {
  if (!agentType) return null;
  const name = String(agentType).replace(/^team:/, '');
  return ROLES.includes(name) ? name : null;
}

function context(input) {
  const cwd = input.cwd || process.cwd();
  const role = roleOf(input.agent_type) || roleOf(envRole());
  const mgr = !input.agent_type && !role ? managerSession(input.session_id) : null;
  const root = mgr?.root && exists(mgr.root) ? findProjectRoot(cwd.startsWith(mgr.root) ? cwd : mgr.root) : findProjectRoot(cwd);
  return {
    input, cwd, root, role, isManager: !!mgr, team: !!role || !!mgr,
    cfg: loadConfig(root), who: role || (mgr ? 'manager' : 'session'),
  };
}

// ---------------------------------------------------------------- approvals (one-time tokens)
const approvalsFile = (root) => path.join(teamDir(root), 'state', 'approvals.json');
function findToken(root, kind, text) {
  if (!hasTeam(root)) return null;
  const list = readJSON(approvalsFile(root), []);
  return list.find((t) => !t.used_at && t.kind === kind && Date.now() - Date.parse(t.created) < TOKEN_TTL_MS
    && (!t.match || text.includes(t.match))) || null;
}
function consumeToken(root, tok, text, who) {
  const list = readJSON(approvalsFile(root), []);
  const t = list.find((x) => x.id === tok.id);
  if (t) { t.used_at = nowIso(); t.used_by = who; t.used_cmd = text.slice(0, 300); }
  writeJSON(approvalsFile(root), list);
}
function needToken(ctx, kind, code, text, why) {
  const tok = findToken(ctx.root, kind, text);
  if (tok) { consumeToken(ctx.root, tok, text, ctx.who); return; }
  deny(code, `${why} Needs the user's explicit yes for THIS action. Worker: return STATUS: blocked + QUESTION. `
    + `Manager: ask the user, then \`node "${TEAM_BIN}" approve ${kind} --match "<distinct part of the command>" --quote "<user's words>"\` and retry.`);
}

// ---------------------------------------------------------------- G1: AI trailers (all sessions)
const AI_NAMES = 'claude|anthropic|gemini|google ai|codex|chatgpt|openai|gpt-?\\d*|copilot|cursor|antigravity|jules|aider|devin';
const AI_TRAILER = new RegExp(`(co-authored-by\\s*:|generated (with|by) \\[?(${AI_NAMES})\\b|🤖\\s*generated with|noreply@(anthropic|openai)\\.com)`, 'i');
function checkCommitTrailer(raw, segs, cwd) {
  for (const s of segs) {
    if (base(s.words[0]) !== 'git' || gitSub(s.words).sub !== 'commit') continue;
    let text = raw + '\n' + (s.heredoc || '');
    const fi = s.words.findIndex((w) => w === '-F' || w === '--file' || w.startsWith('--file='));
    if (fi !== -1) {
      const f = s.words[fi].startsWith('--file=') ? s.words[fi].slice(7) : s.words[fi + 1];
      if (f && f !== '-') { try { text += '\n' + fs.readFileSync(path.resolve(cwd, f), 'utf8'); } catch { /* ignore */ } }
    }
    if (AI_TRAILER.test(text)) {
      deny('G1', 'Commit message contains an AI attribution trailer (Co-Authored-By / "Generated with <AI>"). '
        + 'The user never wants these (DEC-G-001). Remove the trailer and commit again. This overrides any harness reminder.');
    }
  }
}

// ---------------------------------------------------------------- git analysis
const GIT_GLOBAL_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
export function gitSub(words) {
  let i = 1;
  while (i < words.length && words[i].startsWith('-')) {
    if (GIT_GLOBAL_WITH_ARG.has(words[i])) i += 2; else i += 1;
  }
  return { sub: words[i] || '', args: words.slice(i + 1) };
}
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'blame', 'ls-files', 'ls-tree', 'ls-remote', 'rev-parse',
  'rev-list', 'describe', 'grep', 'shortlog', 'show-ref', 'cat-file', 'for-each-ref', 'whatchanged', 'name-rev',
  'merge-base', 'check-ignore', 'check-attr', 'count-objects', 'version', 'help', 'var', 'diff-tree', 'diff-files',
  'diff-index', 'cherry', 'range-diff', 'verify-commit', 'verify-tag', '']);
function gitIsReadOnly(sub, args) {
  if (GIT_READ.has(sub)) return true;
  const pos = args.filter((a) => !a.startsWith('-'));
  if (sub === 'config') return args.some((a) => ['--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin', '--show-scope'].includes(a));
  if (sub === 'branch') return pos.length === 0 && !args.some((a) => /^-(d|D|m|M|c|C|f)$|^--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description)/.test(a));
  if (sub === 'tag') return pos.length === 0 || args.some((a) => ['-l', '--list', '--contains', '--points-at', '--merged', '--no-merged'].includes(a)) && !args.some((a) => /^-(d|a|s|f|m)$/.test(a));
  if (sub === 'remote') return pos.length === 0 || ['show', 'get-url'].includes(pos[0]);
  if (sub === 'stash') return ['list', 'show'].includes(pos[0]);
  if (sub === 'worktree') return pos[0] === 'list';
  if (sub === 'submodule') return pos[0] === 'status' || pos.length === 0;
  if (sub === 'notes') return ['list', 'show'].includes(pos[0]) || pos.length === 0;
  if (sub === 'reflog') return !['expire', 'delete'].includes(pos[0]);
  return false;
}
function checkGit(ctx, seg, raw) {
  const { sub, args } = gitSub(seg.words);
  const has = (re) => args.some((a) => re.test(a));
  // universal (every team role, manager included)
  if (sub === 'push' && (has(/^--force(-with-lease|-if-includes)?(=|$)/) || has(/^-[a-zA-Z]*f[a-zA-Z]*$/) || args.some((a) => /^\+/.test(a)))) {
    deny('G2', 'Force push is never allowed from the team. The user does it by hand if ever needed.');
  }
  if (has(/^--no-verify$/) || (sub === 'commit' && has(/^-[a-zA-Z]*n[a-zA-Z]*$/))) deny('G2', '--no-verify (or commit -n) skips the repo hooks. Not allowed.');
  if (sub === 'commit' && (has(/^--all$/) || has(/^-[a-zA-Z]*a[a-zA-Z]*$/))) deny('G2', '`git commit -a` stages every modified file, including ones you did not touch. `git add <your files>` then commit.');
  if (sub === 'reset' && has(/^--(hard|merge|keep)$/)) deny('G2', '`git reset --hard` destroys uncommitted work (the worktree is shared with the user and other sessions). Not allowed.');
  if (sub === 'clean' && has(/^-[a-zA-Z]*f|^--force$/)) deny('G2', '`git clean -f` deletes untracked files that may belong to the user. Not allowed.');
  if (sub === 'add' && (has(/^(-A|--all|-u|--update|\.|:\/|\*)$/) || args.filter((a) => !a.startsWith('-')).length === 0)) {
    deny('G2', '`git add -A/./-u` stages files you did not touch. Add your own files by path: `git add path/a path/b`.');
  }
  if ((sub === 'checkout' || sub === 'restore') && (args.includes('.') || has(/^(-f|--force)$/) || (sub === 'checkout' && args[0] === '--' && args[1] === '.'))) {
    deny('G2', `\`git ${sub} .\` discards uncommitted changes that may belong to the user. Not allowed.`);
  }
  if (sub === 'branch' && has(/^-D$|^--delete$/) && has(/^(-f|--force)$|^-D$/)) deny('G2', 'Force-deleting a branch is not allowed.');
  if (sub === 'stash' && !gitIsReadOnly(sub, args)) deny('G2', '`git stash` hides changes that may belong to the user or another session. Not allowed.');

  if (ctx.role) {
    if (!gitIsReadOnly(sub, args)) {
      deny('G2', `Workers never write to git (\`git ${sub}\`). Leave changes uncommitted; the manager commits only when the user asks. Read-only git (status/diff/log/show) is fine.`);
    }
    return;
  }
  // manager
  if (sub === 'push') needToken(ctx, 'push', 'G7', raw, '`git push` publishes code.');
}

// ---------------------------------------------------------------- command classes
const PM = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pip', 'pip3', 'uv', 'poetry', 'pipenv', 'flutter', 'dart', 'cargo', 'go', 'gem', 'bundle', 'composer', 'pod', 'dotnet', 'brew', 'pipx']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish']);
const READERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'sed', 'awk', 'gawk',
  'bat', 'strings', 'xxd', 'od', 'hexdump', 'base64', 'cut', 'sort', 'uniq', 'nl', 'tac', 'jq', 'yq', 'source', '.', 'diff',
  'cmp', 'cp', 'scp', 'rsync', 'openssl', 'keytool', 'plutil', 'security', 'python', 'python3', 'node', 'ruby', 'perl', 'vim',
  'vi', 'nano', 'code', 'open', 'pbcopy', 'curl', 'git', 'dotenv', 'envsubst', 'zip', 'tar', 'gpg']);
const REGENERABLE = new Set(['node_modules', 'dist', 'build', '.next', '.nuxt', '.turbo', 'coverage', 'target', '.dart_tool',
  'Pods', 'DerivedData', '.gradle', 'out', '.cache', '.parcel-cache', '.expo', '.svelte-kit', '.vite', '__pycache__',
  '.pytest_cache', '.mypy_cache', 'tmp', '.tmp', '.symlinks', 'ephemeral']);

function isDepsAdd(p, w) {
  const sub = w[1] || '';
  const pkgArgs = w.slice(2).filter((a) => !a.startsWith('-'));
  if (['npm', 'pnpm', 'bun'].includes(p) && ['install', 'i', 'add', 'isntall'].includes(sub)) return pkgArgs.length > 0;
  if (p === 'yarn' && sub === 'add') return true;
  if (['pip', 'pip3'].includes(p) && sub === 'install') return true;
  if (['python', 'python3'].includes(p) && w[1] === '-m' && ['pip', 'ensurepip'].includes(w[2]) && w.includes('install')) return true;
  if (p === 'uv' && (sub === 'add' || (sub === 'pip' && w[2] === 'install'))) return true;
  if (['poetry', 'composer', 'bundle'].includes(p) && ['add', 'require'].includes(sub)) return true;
  if (p === 'pipenv' && sub === 'install' && pkgArgs.length > 0) return true;
  if (['flutter', 'dart'].includes(p) && sub === 'pub' && w[2] === 'add') return true;
  if (p === 'cargo' && sub === 'add') return true;
  if (p === 'go' && sub === 'get') return true;
  if (p === 'dotnet' && sub === 'add' && w[2] === 'package') return true;
  return false;
}
function isGlobalInstall(p, w) {
  const sub = w[1] || '';
  if (['npm', 'pnpm', 'bun'].includes(p) && ['install', 'i', 'add', 'link'].includes(sub) && w.some((a) => a === '-g' || a === '--global')) return true;
  if (p === 'yarn' && sub === 'global') return true;
  if (p === 'brew' && ['install', 'reinstall', 'upgrade', 'uninstall', 'remove', 'tap', 'link'].includes(sub)) return true;
  if (['gem', 'pipx'].includes(p) && sub === 'install') return true;
  if (p === 'cargo' && sub === 'install') return true;
  if (p === 'go' && sub === 'install') return true;
  if (['pip', 'pip3'].includes(p) && sub === 'install' && w.includes('--user')) return true;
  if (['apt', 'apt-get', 'port', 'softwareupdate'].includes(p)) return true;
  // Flutter toolchain: the SDK, its channel and global config are shared by every project on the machine
  if (p === 'flutter' && (['upgrade', 'downgrade'].includes(sub) || (sub === 'channel' && w[2] && !w[2].startsWith('-'))
    || (sub === 'config' && w.slice(2).some((a) => a.startsWith('--') && !['--list', '--machine', '--help'].includes(a))))) return true;
  if (['flutter', 'dart'].includes(p) && sub === 'pub' && w[2] === 'global' && ['activate', 'deactivate'].includes(w[3])) return true;
  if (p === 'fvm' && ['install', 'use', 'global', 'remove', 'destroy'].includes(sub)) return true;
  if (p === 'sdkmanager' && !w.slice(1).every((a) => /^--(list|list_installed|version|help)$/.test(a) || a.startsWith('--sdk_root'))) return true;
  return false;
}
const OUTWARD = [
  [/^gh (pr (create|merge|close|edit|comment|review|ready)|release (create|upload|delete|edit)|workflow (run|enable|disable)|secret (set|delete)|variable (set|delete)|repo (create|delete|edit|rename|archive)|issue (create|comment|close|edit|delete)|run (rerun|cancel))\b/, 'GitHub write'],
  [/^gh api\b.*(\s(-X|--method)\s*(POST|PUT|PATCH|DELETE)\b|\s-[fF]\s|\s--(field|raw-field|input)\b)/i, 'GitHub API write'],
  [/^firebase (deploy|hosting:channel:deploy|functions:delete|firestore:delete|database:(set|update|remove|push)|apps:create|auth:import|appdistribution:(distribute|testers:(add|remove)|group:(create|delete)))\b/, 'Firebase deploy/write/tester distribution'],
  [/^flutterfire configure\b/, 'flutterfire configure (registers apps in the Firebase console, rewrites firebase_options.dart)'],
  [/^shorebird (release|patch)\b|^shorebird (patches|releases)\b(?!\s+(list|info|--help)\b)/, 'Shorebird release/patch (ships code to users\' devices)'],
  [/^flutter install\b/, 'flutter install (uninstalls the existing app first: wipes its data on the device)'],
  [/^ios-deploy\b/, 'install on a real iOS device'],
  [/^supabase (db (push|reset)|functions deploy|secrets (set|unset)|migration repair|link)\b/, 'Supabase write'],
  [/^(vercel|netlify|wrangler|fly|flyctl|railway|heroku)\b(?!\s+(dev|login|whoami|logs|status|ls|list|inspect|help|init|link|pull|--version|-v|--help)\b)/, 'hosting deploy'],
  [/^(eas (submit|build|update)|expo publish)\b/, 'Expo/EAS build or submit'],
  [/^(fastlane|bundle exec fastlane)\b/, 'fastlane'],
  [/^xcrun (altool|notarytool submit|devicectl device (uninstall|install))\b/, 'Apple upload / real device'],
  [/^adb\b.*\buninstall\b/, 'uninstall app (wipes data)'],
  [/^(npm|pnpm|yarn|bun) (publish|unpublish|deprecate|dist-tag)\b|^yarn npm publish\b|^cargo publish\b|^(flutter|dart) pub publish\b|^twine upload\b|^gem push\b/, 'package publish'],
  [/^docker (push|login)\b|^(kubectl (apply|delete|rollout|scale|patch|edit)|helm (install|upgrade|uninstall|rollback)|terraform (apply|destroy|import)|pulumi (up|destroy))\b/, 'infra change'],
  [/^aws\b(?!.*\s(describe|list|get|ls)\b)/, 'AWS write'],
  [/^gcloud\b.*\b(deploy|create|delete|update|set)\b/, 'Google Cloud write'],
  [/^(mail|sendmail|mutt|msmtp)\b/, 'sending email'],
  [/^gsutil (cp|rm|mv|rsync)\b/, 'Cloud Storage write'],
];

// ---------------------------------------------------------------- manager zones
function managerReadable(ctx, abs) {
  const k = knowledgeDir();
  if (isUnder(abs, teamDir(ctx.root)) || isUnder(abs, PLUGIN_ROOT) || (k && isUnder(abs, path.dirname(k)))) return true;
  const rel = relToRoot(ctx.root, abs);
  if (rel === null) { // outside the project: scratch, plans, docs elsewhere
    if (isTmp(abs) || isUnder(abs, path.join(process.env.TEAM_TEST_HOME || process.env.HOME || '', '.claude', 'plans'))) return true;
  }
  if (rel === '') return false; // the project root itself (e.g. Grep over the whole repo)
  return /\.(md|mdx|txt|png|jpe?g|gif|webp|pdf|csv|log)$/i.test(abs) && !/(^|\/)(src|lib|app)\//.test(rel ?? abs);
}
const MANAGER_PROGRAMS = new Set(['git', 'ls', 'pwd', 'date', 'wc', 'echo', 'printf', 'cd', 'test', '[', 'true', 'false',
  'which', 'open', 'basename', 'dirname', 'realpath', 'stat', 'tree', 'mkdir', 'cat', 'head', 'tail', 'sed', 'grep', 'rg', 'jq', 'sleep']);
const MANAGER_PATH_PROGRAMS = new Set(['cat', 'head', 'tail', 'sed', 'grep', 'rg', 'jq', 'tree', 'ls', 'wc', 'stat', 'open']);

// ---------------------------------------------------------------- write lanes (G4 + G5)
function checkWritePath(ctx, abs, how) {
  if (abs === '/dev/null' || abs.startsWith('/dev/')) return;
  const rel = relToRoot(ctx.root, abs);
  const name = path.basename(abs);
  if (isSecretPath(rel ?? abs, ctx.cfg.secret_globs)) {
    deny('G3', `${how} touches a secret file (${name}). Never write keys/passwords into files. Ask the user to put the value in place themselves.`);
  }
  if (rel === null) {
    if (isTmp(abs)) return;
    deny('G5', `${ctx.who} may not write outside the project (${abs}). If this is really needed, return STATUS: blocked + QUESTION.`);
  }
  for (const p of ctx.cfg.protected_paths || []) {
    const g = typeof p === 'string' ? { glob: p } : p;
    if (matchAny(rel, [g.glob])) {
      deny('G4', `\`${rel}\` is protected${g.why ? ` (${g.why})` : ''}: hand edits are lost or forbidden here.`
        + `${g.fix_via ? ` Fix it via: ${g.fix_via}.` : ' Return STATUS: blocked + QUESTION to the manager.'}`);
    }
  }
  const inRuns = rel.startsWith('.team/runs/');
  const ledger = /^\.team\/(DECISIONS\.md|RULES\.md|config\.json|state\/)/.test(rel);
  if (ctx.isManager) {
    if (rel.startsWith('.team/')) return;
    deny('G5', `The manager never edits project files (${rel}). Dispatch dev (code) / qa (tests) / designer (spec) with a brief instead.`);
  }
  switch (ctx.role) {
    case 'dev':
      if (ledger) deny('G5', `dev may not edit ${rel}. Decisions/rules are written by the manager via team.mjs decide|lesson.`);
      return;
    case 'qa':
      if (inRuns || matchAny(rel, ctx.cfg.lanes.qa || [])) return;
      deny('G5', `qa writes only tests (${(ctx.cfg.lanes.qa || []).slice(0, 4).join(', ')}…) and .team/runs/**. \`${rel}\` is product code: report it as STATUS: fail + ERROR with OWNER dev. The checker is never the fixer.`);
      break;
    case 'designer':
      if (inRuns || matchAny(rel, ctx.cfg.lanes.designer || [])) return;
      deny('G5', `designer writes only specs/mockups under .team/runs/<run>/design/. \`${rel}\` is product code: describe the change for dev.`);
      break;
    default:
      if (READONLY_ROLES.includes(ctx.role)) {
        if (inRuns) return;
        deny('G5', `${ctx.role} is read-only: write only your report under .team/runs/<run>/. Report problems with OWNER + FIX; never fix \`${rel}\` yourself.`);
      }
  }
}

// ---------------------------------------------------------------- G8 through file edits
// Adding a package by editing the manifest is the same act as `flutter pub add` / `npm i <pkg>`. In Flutter it is
// the usual way, so the guard compares the dependency names before and after the edit.
const MANIFESTS = {
  'pubspec.yaml': { deps: pubspecDeps, cmds: (n) => [`flutter pub add ${n}`, `dart pub add ${n}`] },
  'package.json': { deps: packageJsonDeps, cmds: (n) => [`npm i ${n}`, `npm install ${n}`, `pnpm add ${n}`, `yarn add ${n}`, `bun add ${n}`] },
};
function textAfterEdit(before, tool, ti) {
  if (tool === 'Write') return String(ti.content ?? '');
  let t = before;
  for (const e of tool === 'MultiEdit' ? (ti.edits || []) : [ti]) {
    const o = String(e.old_string ?? ''); const n = String(e.new_string ?? '');
    if (!o || !t.includes(o)) return null; // the edit itself will fail
    t = e.replace_all ? t.split(o).join(n) : t.replace(o, () => n);
  }
  return t;
}
function checkManifest(ctx, abs, tool, ti) {
  const m = MANIFESTS[path.basename(abs)];
  if (!m) return;
  let before = '';
  try { before = fs.readFileSync(abs, 'utf8'); } catch { /* new file */ }
  const after = textAfterEdit(before, tool, ti);
  if (after == null) return;
  const was = before ? m.deps(before) : new Set();
  const now = m.deps(after);
  if (!was || !now) return; // unparsable JSON: leave it to the tools
  const added = [...now].filter((d) => !was.has(d));
  if (!added.length) return;
  const names = added.join(' ');
  const rel = relToRoot(ctx.root, abs) ?? abs;
  needToken(ctx, 'deps', 'G8', [`${rel}: +${added.join(' +')}`, ...m.cmds(names)].join(' | '),
    `Editing ${rel} adds ${added.length > 1 ? 'dependencies' : 'a dependency'} (${names}), the same as installing ${added.length > 1 ? 'them' : 'it'} (state why the library is needed).`);
}

// ---------------------------------------------------------------- PreToolUse: Bash
function checkBash(ctx, raw) {
  const segs = parseCommand(raw);
  checkCommitTrailer(raw, segs, ctx.cwd);
  if (!ctx.team) return;
  let cwd = ctx.cwd;
  segs.forEach((s, idx) => {
    const w = s.words;
    const p = base(w[0] || '');
    const text = w.join(' ');
    if (p === 'cd' && w[1]) { cwd = path.resolve(cwd, w[1].replace(/^~(?=\/|$)/, process.env.HOME || '')); return; }
    if (s.sudo) deny('G6', '`sudo` is never run by the team. Ask the user to run it themselves.');
    if (SHELLS.has(p) && s.pipeFrom && idx > 0 && ['curl', 'wget'].includes(base(segs[idx - 1].words[0]))) {
      deny('G6', 'Piping a download into a shell (`curl … | sh`) is not allowed. Ask the user.');
    }
    if (p === 'ln' && w.includes('-s') && w.some((a) => /node_modules/.test(a))) {
      deny('G6', 'Never symlink node_modules (pnpm prunes the real store). Clone it: `cp -c -R src/node_modules dst/`.');
    }
    if (p === 'adb' && w.includes('monkey')) deny('G6', '`adb shell monkey` may tap randomly. Launch with `adb shell am start -n <pkg>/<activity>`.');
    if (p === 'rm' && w.some((a) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(a))) {
      for (const t of w.slice(1).filter((a) => !a.startsWith('-'))) {
        const abs = path.resolve(cwd, t);
        const rel = relToRoot(ctx.root, abs);
        const ok = rel === null ? isTmp(abs)
          : isUnder(abs, path.join(teamDir(ctx.root), 'runs')) || (rel !== '' && REGENERABLE.has(path.basename(abs)));
        if (!ok) needToken(ctx, 'delete', 'G6', raw, `Recursive delete of \`${t}\` (not a temp/build folder) can lose data.`);
      }
    }
    if (isGlobalInstall(p, w)) needToken(ctx, 'tools', 'G6', raw, `\`${text.slice(0, 60)}\` installs a system/global tool.`);
    else if (isDepsAdd(p, w)) needToken(ctx, 'deps', 'G8', raw, `\`${text.slice(0, 60)}\` adds a dependency (state why the library is needed).`);
    if (p === 'git') checkGit(ctx, s, raw);
    for (const [re, label] of OUTWARD) {
      if (re.test(text)) needToken(ctx, 'outward', 'G7', raw, `${label}: \`${text.slice(0, 70)}\` acts outside this machine.`);
    }
    for (const r of ctx.cfg.outward_commands || []) {
      try { if (new RegExp(r).test(text)) needToken(ctx, 'outward', 'G7', raw, `Project outward command (${r}).`); } catch { /* bad regex in config */ }
    }
    // G3: reading secret files through the shell
    if (READERS.has(p) || p === 'git') {
      const hit = w.slice(1).find((a) => !a.startsWith('-') && isSecretPath(a, ctx.cfg.secret_globs));
      if (hit) deny('G3', `\`${p}\` on a secret file (${path.basename(hit)}) is not allowed. Ask the user for the specific non-secret fact you need (e.g. "is VAR set?").`);
    }
    // writes through the shell (lanes / protected)
    for (const t of writeTargets(s)) checkWritePath(ctx, path.resolve(cwd, t.replace(/^~(?=\/|$)/, process.env.HOME || '')), `\`${p}\``);
    // manager allowlist
    if (ctx.isManager) {
      const isTeamCli = (p === 'node' && /team\.mjs$/.test(w[1] || '')) || /team\.mjs$/.test(w[0] || '');
      if (isTeamCli) return;
      if (!MANAGER_PROGRAMS.has(p)) {
        deny('G5', `The manager does not run \`${p}\`. Builds/tests → dispatch qa; code changes → dev; investigation → architect. The manager runs only team.mjs, read-only git, and reads under .team/.`);
      }
      if (MANAGER_PATH_PROGRAMS.has(p)) {
        for (const a of w.slice(1).filter((x) => !x.startsWith('-'))) {
          const abs = path.resolve(cwd, a);
          if (exists(abs) && !managerReadable(ctx, abs)) {
            deny('G5', `The manager does not read project code (${relToRoot(ctx.root, abs) ?? abs}). Dispatch architect/reviewer and read their report.`);
          }
        }
      }
    }
  });
}

// ---------------------------------------------------------------- PreToolUse: Read / Grep / Glob
function checkRead(ctx, tool, ti) {
  if (!ctx.team) return;
  const target = ti.file_path || ti.notebook_path || ti.path || (tool === 'Grep' ? ctx.cwd : null);
  if (!target) return;
  const abs = path.resolve(ctx.cwd, target);
  if (tool !== 'Glob' && isSecretPath(relToRoot(ctx.root, abs) ?? abs, ctx.cfg.secret_globs)) {
    deny('G3', `Reading ${path.basename(abs)} is not allowed (secrets). Ask the user for the specific non-secret fact you need.`);
  }
  if (ctx.isManager && tool !== 'Glob' && !managerReadable(ctx, abs)) {
    deny('G5', `The manager does not read project code (${relToRoot(ctx.root, abs) ?? abs}). Dispatch architect (or reviewer) with the question and read its report.`);
  }
}

// ---------------------------------------------------------------- PreToolUse: Agent dispatch (G10)
function checkDispatch(ctx, ti) {
  if (!ctx.isManager) return;
  const role = roleOf(ti.subagent_type);
  if (!role) {
    deny('G10', `The manager dispatches only team workers (team:${ROLES.join(', team:')}). \`${ti.subagent_type || 'general-purpose'}\` is outside the team. Use team:architect for investigation.`);
  }
  const id = currentRunId(ctx.root);
  const problem = briefProblem(ti.prompt, role, ctx.cfg, id ? loadStatus(ctx.root, id) : null);
  if (problem) deny('G10', problem);
}

// ---------------------------------------------------------------- handlers
function pre(input) {
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  const ctx = context(input);
  if (tool === 'Bash') {
    const raw = String(ti.command || '');
    // the manager session is marked when the main thread runs `team.mjs start|resume` (or the user types /team:lead)
    if (!input.agent_type && !envRole()) {
      for (const s of parseCommand(raw)) {
        const w = s.words; const i = w.findIndex((x) => /team\.mjs$/.test(x));
        if (i === -1) continue;
        if (['start', 'resume'].includes(w[i + 1])) { markManager(input.session_id, findProjectRoot(ctx.cwd), 'team.mjs ' + w[i + 1]); }
        if (w[i + 1] === 'end') unmarkManager(input.session_id);
      }
    }
    const ctx2 = context(input);
    if (ctx2.team) snapshotLocks(ctx2, raw);
    return checkBash(ctx2, raw);
  }
  if (['Read', 'Grep', 'Glob'].includes(tool)) return checkRead(ctx, tool, ti);
  if (tool === 'ReadMany') { for (const p of ti.paths || []) checkRead(ctx, 'Read', { file_path: String(p) }); return; }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    if (!ctx.team) return;
    const fp = ti.file_path || ti.notebook_path;
    if (fp) {
      const abs = path.resolve(ctx.cwd, fp);
      checkWritePath(ctx, abs, tool);
      if (tool !== 'NotebookEdit') checkManifest(ctx, abs, tool, ti);
    }
    return;
  }
  if (tool === 'Agent' || tool === 'Task') return checkDispatch(ctx, ti);
}

// G9: lockfile watch around package-manager commands
const LOCKS = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'Podfile.lock', 'pubspec.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Gemfile.lock', 'composer.lock', 'go.sum'];
const lockSnap = (sid) => path.join(stateDir(), 'locks', `${String(sid).replace(/[^\w.-]/g, '_')}.json`);
const LOCK_SKIP = new Set([...REGENERABLE, '.git', '.team', 'vendor']);
/** Lockfiles at the root and up to 3 folders down (ios/Podfile.lock, apps/shop/pubspec.lock, apps/shop/ios/Podfile.lock). */
function findLocks(root, maxDepth = 3, budget = { dirs: 3000 }) {
  const found = [];
  const walk = (rel, depth) => {
    if (--budget.dirs < 0) return;
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && LOCKS.includes(e.name)) found.push(r);
      else if (e.isDirectory() && depth < maxDepth && !LOCK_SKIP.has(e.name) && !e.name.startsWith('.')) walk(r, depth + 1);
    }
  };
  walk('', 0);
  return found;
}
function hashLocks(root) {
  const out = {};
  for (const f of findLocks(root)) {
    try { out[f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(root, f))).digest('hex'); } catch { /* absent */ }
  }
  return out;
}
function snapshotLocks(ctx, raw) {
  if (!parseCommand(raw).some((s) => PM.has(base(s.words[0])))) return;
  writeJSON(lockSnap(ctx.input.session_id + (ctx.input.agent_id || process.env.TEAM_WORKER || '')), { root: ctx.root, at: nowIso(), locks: hashLocks(ctx.root) });
}
// ---------------------------------------------------------------- worker bookkeeping (Claude subagents)
// The manager no longer spends a turn per dispatch on `team.mjs agent/phase`: the hooks write RUN/workers/<key>.json.
function responseText(tr) {
  if (typeof tr === 'string') return tr;
  if (!tr || typeof tr !== 'object') return '';
  const parts = [];
  for (const c of Array.isArray(tr.content) ? tr.content : []) if (c?.type === 'text' && c.text) parts.push(c.text);
  for (const k of ['result', 'text', 'output']) if (typeof tr[k] === 'string') parts.push(tr[k]);
  return parts.join('\n');
}
function recordDispatch(input) {
  const ti = input.tool_input || {};
  const role = roleOf(ti.subagent_type);
  if (!role || input.agent_type) return;
  const ctx = context(input);
  if (!ctx.isManager) return;
  const dir = activeRunDir(ctx.root);
  if (!dir) return;
  const tr = input.tool_response;
  const agentId = (tr && typeof tr === 'object' && tr.agentId)
    || /agentId["'\s:]+([\w-]{6,})/.exec(typeof tr === 'string' ? tr : JSON.stringify(tr || ''))?.[1] || null;
  const meta = recordWorkerStart(dir, { role, brief: ti.prompt, agentId, extra: { session_transcript: input.transcript_path || null } });
  if (!meta || meta.status !== 'running') return;
  const background = tr && typeof tr === 'object' && (tr.isAsync || /async/.test(String(tr.status || '')));
  if (background) return; // SubagentStop records the reply
  const text = responseText(tr);
  if (extractReply(text)) recordWorkerReply(meta, text);
}
function firstUserText(transcript) {
  if (!transcript || !exists(transcript)) return '';
  for (const l of fs.readFileSync(transcript, 'utf8').split('\n', 50)) {
    try {
      const j = JSON.parse(l);
      const msg = j.message || j;
      if (j.type !== 'user' && msg.role !== 'user') continue;
      if (typeof msg.content === 'string') return msg.content;
      if (Array.isArray(msg.content)) return msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    } catch { /* skip */ }
  }
  return '';
}
function recordStop(input, role, text) {
  const mgr = managerSession(input.session_id);
  if (!mgr?.root) return;
  const dir = activeRunDir(mgr.root);
  if (!dir) return;
  const metas = workerMetas(dir);
  let meta = input.agent_id
    ? metas.find((m) => m.agentId === input.agent_id)
    : metas.find((m) => m.native && m.role === role && m.status === 'running'); // older hosts: no agent_id
  // ctx = how big this worker's context is now: a SendMessage continuation starts from it (cached for ~5 minutes)
  const extra = {
    transcript: input.agent_transcript_path || null, session_transcript: input.transcript_path || null,
    ctx: input.agent_transcript_path ? lastContextTokens(input.agent_transcript_path) || null : null,
  };
  if (!meta) meta = recordWorkerStart(dir, { role, brief: firstUserText(input.agent_transcript_path), agentId: input.agent_id, extra });
  // every round counts: the first reply, and each reply after a SendMessage continuation
  if (meta) recordWorkerReply(meta, text || '', Object.fromEntries(Object.entries(extra).filter(([, v]) => v)));
}
/** SendMessage to a team worker = the same worker (same context) gets its next step. */
function recordResume(input) {
  if (input.agent_type) return;
  const to = String(input.tool_input?.to || '').trim();
  if (!to) return;
  const ctx = context(input);
  if (!ctx.isManager) return;
  const dir = activeRunDir(ctx.root);
  if (!dir) return;
  const meta = workerMetas(dir).find((m) => m.native && (m.agentId === to || m.key === to));
  if (meta && meta.status !== 'running') recordWorkerResume(meta);
}

function post(input) {
  if (input.tool_name === 'Agent' || input.tool_name === 'Task') return recordDispatch(input);
  if (input.tool_name === 'SendMessage') return recordResume(input);
  if (input.tool_name !== 'Bash') return;
  const f = lockSnap(input.session_id + (input.agent_id || process.env.TEAM_WORKER || ''));
  const snap = readJSON(f);
  if (!snap) return;
  try { fs.unlinkSync(f); } catch { /* ignore */ }
  const now = hashLocks(snap.root);
  const changed = [...new Set([...Object.keys(now), ...Object.keys(snap.locks)])].filter((k) => now[k] !== snap.locks[k]);
  if (!changed.length) return;
  const recent = readJSON(approvalsFile(snap.root), []).some((t) => t.kind === 'deps' && t.used_at && Date.now() - Date.parse(t.used_at) < 15 * 60 * 1000);
  if (recent) return;
  process.stdout.write(contextOutput(HOST, 'PostToolUse', `[team guard G9] ${changed.join(', ')} changed without an approved dependency change. `
    + 'Restore the lockfile (`git checkout -- <lockfile>` is a git write: ask the manager) and prefer frozen installs '
    + '(`npm ci`, `pnpm install --frozen-lockfile`, `flutter pub get --enforce-lockfile`). Mention it in your reply.'));
}

const CORRECTION = /(sai rồi|không phải|đừng|sao lại|tôi đã nói|đã bảo|lại nữa|hoàn tác|bỏ đi|làm lại|không đúng|wrong|that's not|don't|I said|undo|revert)/i;
const STOP = /^\s*(dừng|dung lai|pause|stop|tạm dừng|ngưng)\b/i;
function prompt(input) {
  const text = String(input.prompt || '');
  const cwd = input.cwd || process.cwd();
  const out = [];
  if (!envRole() && /(?:^|[\s>])\/?team:lead\b|^\s*\/lead\b/.test(text)) {
    markManager(input.session_id, findProjectRoot(cwd), 'prompt');
    out.push(`[team] TEAM_BIN=${TEAM_BIN}`);
    const kh = knowledgeHome();
    if (!kh.ok) out.push(`[team] WARNING: shared knowledge missing (${kh.problem}): the team rules and global decisions are NOT loaded on this machine. Tell the user first, in Vietnamese. Fix: ${knowledgeFix(TEAM_BIN)}`);
  }
  if (managerSession(input.session_id)) {
    if (STOP.test(text)) out.push(`[team] The user said STOP: dispatch nothing new, stop running workers (Claude Code: TaskStop; CLI workers: \`node "${TEAM_BIN}" kill --all\`), report where things stand, wait.`);
    else if (CORRECTION.test(text)) out.push(`[team] If this message corrects the team: (1) do what the user says first; (2) propose ONE lesson line and record it with \`node "${TEAM_BIN}" lesson add …\` or \`decide …\`, Source = the user's words.`);
  }
  if (out.length) process.stdout.write(contextOutput(HOST, 'UserPromptSubmit', out.join('\n')) + '\n');
}

function lastAssistantText(input) {
  if (typeof input.last_assistant_message === 'string') return input.last_assistant_message;
  const tp = input.agent_transcript_path;
  if (!tp || !exists(tp)) return null;
  const lines = fs.readFileSync(tp, 'utf8').trim().split('\n').reverse();
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      const msg = j.message || j;
      if ((j.type === 'assistant' || msg.role === 'assistant') && Array.isArray(msg.content)) {
        const t = msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        if (t.trim()) return t;
      }
    } catch { /* skip */ }
  }
  return null;
}
function subagentStop(input) {
  const role = roleOf(input.agent_type);
  if (!role) return;
  const text = lastAssistantText(input);
  if (text != null && !input.stop_hook_active && !/^STATUS:\s*(ok|warn|fail|blocked)\b/m.test(text)) {
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason: 'End your reply with the CONTRACT §R block: STATUS (ok|warn|fail|blocked) / OUTPUT / SUMMARY / NEXT, plus ERROR or QUESTION when needed.',
    }));
    return;
  }
  recordStop(input, role, text);
}

// ---------------------------------------------------------------- main
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const mode = process.argv[2];
  const hi = process.argv.indexOf('--host');
  if (hi !== -1 && process.argv[hi + 1]) HOST = process.argv[hi + 1];
  const input = normalizeHookInput(readStdin(), HOST);
  if (process.env.TEAM_GUARD_DEBUG) {
    try {
      fs.mkdirSync(stateDir(), { recursive: true });
      const { tool_input: ti, last_assistant_message: lam, prompt: pr, ...rest } = input;
      fs.appendFileSync(path.join(stateDir(), 'guard-debug.jsonl'), JSON.stringify({
        at: nowIso(), mode, ...rest, tool_input_keys: ti ? Object.keys(ti) : undefined,
        subagent_type: ti?.subagent_type, command: ti?.command?.slice(0, 120), file: ti?.file_path,
        prompt: pr?.slice(0, 120), last_assistant_message: typeof lam === 'string' ? lam.slice(-200) : lam,
      }) + '\n');
    } catch { /* ignore */ }
  }
  let code = 0;
  try {
    if (mode === 'pre') pre(input);
    else if (mode === 'post') post(input);
    else if (mode === 'prompt') prompt(input);
    else if (mode === 'subagent-stop') subagentStop(input);
  } catch (e) {
    if (e instanceof Deny) code = emitDeny(e);
    else logError(e);
  }
  process.exit(code);
}

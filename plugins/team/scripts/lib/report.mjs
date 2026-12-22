// Daily Report (DEC-G-041, DEC-G-042, DEC-G-043, DEC-G-044, DEC-G-045): every /team:lead run and every own git commit
// outside a run, of one local day, across the projects registered on this machine (lib/projects.mjs). `team.mjs report`
// prints the data (with commit bodies, changed docs and run plans for the lead to read) and a draft; the lead only
// rewrites the titles. Lines are labelled (App) [<app display name>] and are Done or In Progress. A worktree that shares
// its repository with other worktrees reads only its own branch and its runs' branches (Done once pushed, DEC-G-045), so
// one commit never shows under two projects. Local time throughout: the day is [00:00, next 00:00) in the process's
// time zone, never today() (a UTC date). Git runs only through the runner passed in (team.mjs `git`: spawnSync, no
// shell) and only reads: rev-parse, config, for-each-ref, log, merge-base.
import fs from 'node:fs';
import path from 'node:path';
import { TEAM_BIN, exists, isDir, hasTeam, teamDir, loadConfig, loadStatus, readJSON, readText, runDir, workerMetas } from './common.mjs';
import { detectStack } from './stacks.mjs';

const pad = (n) => String(n).padStart(2, '0');
const firstLine = (s) => (String(s || '').split('\n').find((l) => l.trim()) || '').trim();
const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const lines = (s) => String(s || '').split('\n').filter(Boolean);
function validDate(y, m, d) {
  const t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
}
/** A local time as ISO 8601 with its UTC offset, e.g. 2026-12-18T00:00:00+07:00 (what `git log --since` reads). */
function localIso(d) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/**
 * The local day a report covers. arg: none = today; "dd/MM" = the latest such day not after today (by `now`);
 * "dd/MM/yyyy". Throws an Error on anything else, or a day that does not exist (31/02).
 * → { start: Date, end: Date, dm: 'dd/MM', dmy: 'dd/MM/yyyy', iso: 'yyyy-MM-dd' }
 */
export function reportDay(arg, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let y = today.getFullYear(); let m = today.getMonth() + 1; let d = today.getDate();
  if (arg !== undefined && arg !== null) {
    const s = typeof arg === 'string' ? arg.trim() : '';
    const mt = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(s);
    if (!mt) throw new Error(`--date must be dd/MM or dd/MM/yyyy, e.g. 18/12 (got ${JSON.stringify(arg)})`);
    d = Number(mt[1]); m = Number(mt[2]);
    if (mt[3]) {
      y = Number(mt[3]);
      if (!validDate(y, m, d)) throw new Error(`--date ${s}: no such day`);
    } else {
      // 29/02 may need a few years back; a day that never exists (31/02) is not found in any year
      y = null;
      for (let yy = today.getFullYear(); yy >= today.getFullYear() - 8 && y === null; yy--) {
        if (validDate(yy, m, d) && new Date(yy, m - 1, d) <= today) y = yy;
      }
      if (y === null) throw new Error(`--date ${s}: no such day`);
    }
  }
  return {
    start: new Date(y, m - 1, d), end: new Date(y, m - 1, d + 1),
    dm: `${pad(d)}/${pad(m)}`, dmy: `${pad(d)}/${pad(m)}/${String(y).padStart(4, '0')}`, iso: `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`,
  };
}

// ---------------------------------------------------------------- labels: (Category) [Name] (DEC-G-042, DEC-G-044)
/** A usable app name: one line of 1-40 characters, XML entities decoded, no `$` (an unexpanded variable), no leading `@` (a resource reference). */
function goodName(v) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
  return s.length >= 1 && s.length <= 40 && !/[\r\n]/.test(s) && !s.includes('$') && !s.startsWith('@') ? s : '';
}
/** APP_NAME of a mobile-ci config: the first assignment, quotes removed, `${APP_NAME:-X}` / `${APP_NAME-X}` / `${APP_NAME:=X}` → X. */
function shellAppName(text) {
  const head = /^\s*(export\s+)?APP_NAME=/;
  const line = text.split('\n').find((l) => head.test(l));
  if (!line) return '';
  let v = line.replace(head, '').trim();
  const q = /^(["'])(.*?)\1/.exec(v);
  v = q ? q[2] : (/^\$\{[^}]*\}/.exec(v)?.[0] ?? v.split(/\s/)[0]);
  const d = /^\$\{APP_NAME(?::-|-|:=)(.*)\}$/.exec(v);
  return d ? d[1].replace(/^(["'])(.*)\1$/, '$2') : v;
}
const plistName = (text) => /<key>\s*CFBundleDisplayName\s*<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(text)?.[1] ?? '';
const stringsName = (text) => /<string\s+name\s*=\s*"app_name"[^>]*>([\s\S]*?)<\/string>/.exec(text)?.[1] ?? '';
const manifestLabel = (text) => /android:label\s*=\s*"([^"]*)"/.exec(text)?.[1] ?? '';
/**
 * The app's display name from its own config files (read only; no git, no .env*), in the project folder and in the
 * stack's app folder: mobile-ci APP_NAME, Capacitor appName, Expo / React Native app.json, iOS CFBundleDisplayName,
 * Android app_name / android:label, package.json productName. The first usable one wins; '' = none.
 */
function appName(root, cfg) {
  const stack = cfg?.stack && typeof cfg.stack === 'object' ? cfg.stack : detectStack(root);
  const dirs = [root];
  if (typeof stack?.dir === 'string' && stack.dir) dirs.push(path.join(root, stack.dir));
  const plists = (d) => {
    let subs = [];
    try { subs = fs.readdirSync(path.join(d, 'ios')).sort(); } catch { /* no ios folder */ }
    return ['ios/Runner/Info.plist', ...subs.map((s) => `ios/${s}/Info.plist`)];
  };
  const sources = [
    (d) => shellAppName(readText(path.join(d, 'mobile-ci/mobile.config.sh'))),
    (d) => readJSON(path.join(d, 'capacitor.config.json'), {})?.appName,
    (d) => ['capacitor.config.ts', 'capacitor.config.js'].map((f) => /appName\s*:\s*(['"`])(.+?)\1/.exec(readText(path.join(d, f)))?.[2]).find(goodName),
    (d) => { const a = readJSON(path.join(d, 'app.json'), {}); return goodName(a?.expo?.name) ? a.expo.name : a?.displayName; },
    (d) => plists(d).map((f) => plistName(readText(path.join(d, f)))).find(goodName),
    (d) => ['android/app/src/main/res/values/strings.xml', 'app/src/main/res/values/strings.xml'].map((f) => stringsName(readText(path.join(d, f)))).find(goodName)
      || ['android/app/src/main/AndroidManifest.xml', 'app/src/main/AndroidManifest.xml'].map((f) => manifestLabel(readText(path.join(d, f)))).find(goodName),
    (d) => readJSON(path.join(d, 'package.json'), {})?.productName,
  ];
  for (const src of sources) {
    for (const d of dirs) {
      const name = goodName(src(d));
      if (name) return name;
    }
  }
  return '';
}
/** Label of a project's report lines: config report.category / report.name, else App and the app's display name (or the folder name). */
export function projectLabel(root, cfg) {
  const own = (k) => (typeof cfg?.report?.[k] === 'string' ? cfg.report[k].trim() : '');
  return { category: own('category') || 'App', name: own('name') || appName(root, cfg) || path.basename(root) };
}
/** First problem with config `report` ({ category, name }: strings, one line, ≤ 40 characters), or null. */
export function reportConfigProblem(r) {
  if (r == null) return null;
  if (typeof r !== 'object' || Array.isArray(r)) return 'report must be an object: { "category": "App|Web|Tool|…", "name": "<name in the report>" }';
  for (const k of ['category', 'name']) {
    if (!(k in r)) continue;
    if (typeof r[k] !== 'string') return `report.${k} must be a string`;
    if (r[k].length > 40) return `report.${k} must be 40 characters at most`;
    if (/[\r\n]/.test(r[k])) return `report.${k} must be one line`;
  }
  return null;
}

// ---------------------------------------------------------------- runs (DEC-G-043)
function loadRuns(root) {
  let names = [];
  try { names = fs.readdirSync(path.join(teamDir(root), 'runs')).sort(); } catch { return []; }
  return names.map((id) => ({ id, st: loadStatus(root, id) })).filter((r) => r.st && typeof r.st === 'object');
}
/** Every moment a run did something (ms): created, ended, next step, plan approval, worktree, ship, PR, phases, workers. */
function runMarks(root, id, st) {
  const at = [st.created, st.ended, st.next_at, st.plan_approved_at, st.worktree?.created, st.ship?.at, st.pr?.at,
    ...Object.values(st.phases || {}).map((p) => p?.at)];
  for (const w of workerMetas(runDir(root, id))) at.push(w.started, w.ended, w.resumed);
  return at.filter((t) => typeof t === 'string').map((t) => Date.parse(t)).filter((t) => Number.isFinite(t));
}
/** Done = ended ok by the end of that day with its work in a PR (or nothing to ship); anything else is In Progress. */
function runStatus(st, day) {
  const ended = typeof st.ended === 'string' ? Date.parse(st.ended) : NaN;
  const shipped = !!st.pr || !st.worktree || ['nothing', 'local'].includes(st.ship?.state);
  return ended < day.end.getTime() && st.result === 'done' && shipped ? 'Done' : 'In Progress';
}

// ---------------------------------------------------------------- commits outside runs (DEC-G-041)
class GitFail extends Error {}
/**
 * The user's own commits of that day that belong to no run (`runs`: every run of the project, cancelled ones too),
 * one item per branch, and the moments (ms) of the ones made on a run's branch: activity: Map(run id → [ms]).
 * Adds a note and finds nothing when the folder is not a git repo or user.email is not set.
 * `shared` (a worktree whose repository other worktrees use too, sharedRoots): only the branch checked out there and the
 * branches of its own runs are read, without the trunk's commits; that branch is the base, Done once pushed (DEC-G-045).
 */
function commitItems(root, cfg, runs, day, git, label, notes, shared = false) {
  const none = { items: [], activity: new Map() };
  const run = (args) => {
    const r = git(args, root);
    if (!r.ok) throw new GitFail(firstLine(r.err) || `git ${args[0]} failed`);
    return r.out;
  };
  const inside = git(['rev-parse', '--is-inside-work-tree'], root);
  if (!inside.ok) {
    notes.push({ root, note: /not a git repository/i.test(inside.err) ? 'not a git repository: only /team:lead runs are listed'
      : `git error: ${firstLine(inside.err) || 'git rev-parse failed'}` });
    return none;
  }
  const em = git(['config', 'user.email'], root);
  if (!em.ok && em.err) throw new GitFail(firstLine(em.err));
  const email = em.out.trim().toLowerCase();
  if (!email) {
    notes.push({ root, note: 'git user.email is not set: commits outside /team:lead runs are left out (git config user.email <your email>)' });
    return none;
  }
  const from = day.start.getTime(); const to = day.end.getTime();
  const remote = cfg.git?.remote || 'origin';
  const has = (ref) => git(['rev-parse', '--verify', '-q', `${ref}^{commit}`], root).ok;
  // the repository's main line: what <remote>/HEAD points at, else main / master; '' = none
  let trunkMemo = null;
  const trunk = () => {
    if (trunkMemo !== null) return trunkMemo;
    const h = git(['rev-parse', '--abbrev-ref', `${remote}/HEAD`], root);
    if (h.ok && h.out.startsWith(`${remote}/`) && h.out !== `${remote}/HEAD`) trunkMemo = h.out.slice(remote.length + 1);
    else trunkMemo = ['main', 'master'].find((b) => has(`refs/heads/${b}`) || has(`refs/remotes/${remote}/${b}`)) || '';
    return trunkMemo;
  };
  const runBranches = new Set(runs.map((r) => r.st.worktree?.branch).filter((b) => typeof b === 'string' && b));
  // a shared repository: only this worktree's branch and its runs' branches, minus the trunk's commits (DEC-G-045)
  let own = null; let notTrunk = [];
  if (shared) {
    const head = run(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    if (head && head !== 'HEAD') own = head;
    else notes.push({ root, note: 'detached HEAD in a worktree that shares its repository: commits outside /team:lead runs are left out' });
    const t = trunk();
    if (t && own !== t) notTrunk = [`refs/heads/${t}`, `refs/remotes/${remote}/${t}`].filter(has).map((r) => `^${r}`);
  }
  // branches whose tip moved that day or later; older ones cannot hold a commit of that day
  const branches = lines(run(['for-each-ref', '--format=%(refname)%09%(committerdate:unix)%09%(objectname)', 'refs/heads'])).map((l) => {
    const [ref, t, sha] = l.split('\t');
    return { ref, name: ref.replace(/^refs\/heads\//, ''), tip: Number(t) * 1000, sha };
  }).filter((b) => b.tip >= from && (!shared || b.name === own || runBranches.has(b.name)));
  const commits = new Map(); // hash → { hash, at, subject, on: Map(branch → position in its log, 0 = tip) }
  for (const b of branches) {
    const out = run(['log', '--no-merges', `--since=${localIso(day.start)}`, '--format=%H%x1f%ae%x1f%aI%x1f%s', b.ref, ...notTrunk, '--', '.']);
    lines(out).forEach((l, pos) => {
      const [hash, ae, ai, ...rest] = l.split('\x1f');
      const at = Date.parse(ai);
      if (!hash || String(ae || '').toLowerCase() !== email || !(at >= from && at < to)) return;
      const c = commits.get(hash) || { hash, at, subject: rest.join('\x1f'), on: new Map() };
      c.on.set(b.name, pos);
      commits.set(hash, c);
    });
  }
  if (!commits.size) return none;

  // base: config git.base, else this worktree's own branch when the repository is shared, else the trunk
  const base = (typeof cfg.git?.base === 'string' ? cfg.git.base : '') || own || trunk() || 'main';
  const baseRefs = [`refs/heads/${base}`, `refs/remotes/${remote}/${base}`].filter(has);
  // commits of that day already in the base (local or remote), and those made straight on it (its first-parent line,
  // not brought in by a merge). No pathspec, so merges are never simplified away.
  const since = `--since=${localIso(day.start)}`;
  const inBase = new Set(baseRefs.length ? lines(run(['log', since, '--format=%H', ...baseRefs])) : []);
  const baseLine = new Set(baseRefs.length ? lines(run(['log', '--first-parent', since, '--format=%H', ...baseRefs])) : []);

  // commits that belong to a run: made on its branch, its squash-merged PR (#N), or its ship commit
  const owner = new Map(); // hash → id of the run whose branch it was made on
  for (const { id, st } of runs) {
    const br = st.worktree?.branch;
    if (!br || !branches.some((b) => b.name === br)) continue;
    // the run's own commits: its branch's first-parent line since it was cut. Base commits it holds (older than the
    // cut, brought in by ship's merge of the base, or fast-forwarded in when ship had nothing of its own) are not its work.
    const r = st.worktree.base_sha ? git(['log', '--first-parent', '--no-merges', '--format=%H', `${st.worktree.base_sha}..refs/heads/${br}`], root) : { ok: false };
    const made = r.ok ? lines(r.out) : [...commits.values()].filter((c) => c.on.has(br)).map((c) => c.hash);
    for (const h of made) if (!baseLine.has(h)) owner.set(h, id);
  }
  const activity = new Map();
  for (const c of commits.values()) {
    const id = owner.get(c.hash);
    if (!id) continue;
    if (!activity.has(id)) activity.set(id, []);
    activity.get(id).push(c.at);
  }
  const prNums = new Set(runs.map((r) => /\/pull\/(\d+)\/?$/.exec(String(r.st.pr?.url || ''))?.[1]).filter(Boolean));
  const shipSubjects = new Set(runs.map((r) => firstLine(r.st.ship?.message)).filter(Boolean));
  const left = [...commits.values()].filter((c) => !owner.has(c.hash) && !prNums.has(/\(#(\d+)\)\s*$/.exec(c.subject)?.[1])
    && !shipSubjects.has(c.subject.trim()));
  if (!left.length || (shared && !own)) return { items: [], activity }; // detached in a shared repository: noted above

  const mergedMemo = new Map();
  const isMerged = (b) => {
    if (!mergedMemo.has(b)) mergedMemo.set(b, baseRefs.some((t) => git(['merge-base', '--is-ancestor', `refs/heads/${b}`, t], root).ok));
    return mergedMemo.get(b);
  };
  // a commit goes to the branch other than the base (and other than a run's) it is nearest the tip of; else the base.
  // A commit made straight on the base stays with the base. One that came into the base through a merge is claimed only
  // by such a branch that is merged into the base itself, so work on the base never shows as an unmerged branch's
  // (DEC-G-041: In Progress only while unmerged), and not by one whose tip sits on the base's first-parent line (cut from
  // the base with no commit of its own, e.g. right after the merge): it holds the merge, not the merged work.
  const tipOf = new Map(branches.map((b) => [b.name, b.sha]));
  const groups = new Map();
  for (const c of left) {
    const onBase = c.on.has(base) || inBase.has(c.hash);
    let best = null;
    for (const [b, pos] of baseLine.has(c.hash) ? [] : c.on) {
      if (b === base || runBranches.has(b) || (onBase && (baseLine.has(tipOf.get(b)) || !isMerged(b)))) continue;
      if (!best || pos < best.pos || (pos === best.pos && b < best.b)) best = { b, pos };
    }
    const key = best ? best.b : base;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const info = commitInfo(left.map((c) => c.hash), root, git);
  const items = [];
  for (const [b, list] of groups) {
    const merged = b === base || isMerged(b);
    list.sort((x, y) => y.at - x.at); // newest first, like git log
    const item = {
      kind: 'branch', ...label, root, status: merged ? 'Done' : 'In Progress', title: null, start: Math.min(...list.map((c) => c.at)),
      branch: b, base, merged, commits: list.map((c) => c.subject),
    };
    // a worktree's own long-lived branch (e.g. apps/<name>) is never merged into the trunk: Done once every commit of
    // that day is on its remote-tracking branch, In Progress while one is local only (DEC-G-045)
    if (shared && own && b === own && b === base && own !== trunk()) {
      const up = `refs/remotes/${remote}/${own}`;
      const pushed = has(up) && list.every((c) => git(['merge-base', '--is-ancestor', c.hash, up], root).ok);
      Object.assign(item, { status: pushed ? 'Done' : 'In Progress', pushed, upstream: `${remote}/${own}` });
    }
    // what the commits say and the docs they add or change: the lead reads them for the cause and the fixes (DEC-G-044)
    item.bodies = list.map((c) => info.get(c.hash)).filter((x) => x?.text).map((x) => ({ h: x.h, text: x.text }));
    const seen = new Set();
    item.docs = [];
    for (const c of list) {
      for (const p of info.get(c.hash)?.docs || []) if (!seen.has(p)) { seen.add(p); item.docs.push({ h: info.get(c.hash).h, path: p }); }
    }
    items.push(item);
  }
  return { items, activity };
}
const TRAILER = /^(co-authored-by|signed-off-by|change-id|reviewed-by)\s*:/i;
const DOC = /\.(md|mdx|markdown|rst|adoc)$/i;
// git C-quotes a path holding a non-ASCII byte, a control character, '"' or '\' (core.quotePath), e.g.
// "docs/\355\225\234.md": decode it to the real UTF-8 path so such a doc still matches DOC. A plain path is returned as is.
const C_ESC = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
function unquotePath(p) {
  if (p.length < 2 || p[0] !== '"' || p[p.length - 1] !== '"') return p;
  const src = Buffer.from(p.slice(1, -1), 'utf8'); const out = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== 0x5c || i + 1 >= src.length) { out.push(src[i]); continue; }
    const oct = src.toString('latin1', i + 1, i + 4);
    if (/^[0-3][0-7]{2}$/.test(oct)) { out.push(parseInt(oct, 8)); i += 3; continue; }
    const e = String.fromCharCode(src[++i]);
    out.push(e in C_ESC ? C_ESC[e] : src[i]);
  }
  return Buffer.from(out).toString('utf8');
}
/**
 * Body and changed docs of each commit, in one git call: Map(hash → { h: short hash, text: body on one line without
 * trailers, ≤ 200 characters, docs: [paths added or changed, not deleted] }). Empty when git fails: never throws.
 * --name-status, not --diff-filter=d: that filter drops a commit with no file left (empty, or deletions only) and its body.
 */
function commitInfo(hashes, root, git) {
  const info = new Map();
  if (!hashes.length) return info;
  const r = git(['log', '--no-walk=unsorted', '--format=%x1e%H%x1f%h%x1f%b%x1d', '--name-status', ...hashes], root);
  if (!r.ok) return info;
  for (const rec of String(r.out || '').split('\x1e').slice(1)) {
    const [head, files = ''] = rec.split('\x1d');
    const [hash, h, ...body] = head.split('\x1f');
    const text = clip(lines(body.join('\x1f')).map((l) => l.trim()).filter((l) => l && !TRAILER.test(l)).join(' '), 200);
    const docs = lines(files).map((l) => l.split('\t')).filter((f) => f.length > 1 && !/^D/.test(f[0])).map((f) => unquotePath(f[f.length - 1])).filter((p) => DOC.test(p));
    info.set(hash, { h, text, docs });
  }
  return info;
}

// ---------------------------------------------------------------- collect + render
function missingWhy(root) {
  if (isDir(root)) return hasTeam(root) ? null : 'no .team/ folder any more';
  const vol = /^\/Volumes\/[^/]+/.exec(String(root))?.[0];
  return vol && !isDir(vol) ? `drive not mounted? (${vol} not found)` : 'folder not found';
}
/**
 * The roots (of those the report lists) whose repository is shared: a linked worktree (git dir ≠ common dir), or one
 * whose common dir another listed root uses from another work tree. All of them see the same branches, so each reads
 * only its own (DEC-G-045). A git failure = not shared.
 */
function sharedRoots(roots, git) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const where = [];
  for (const root of roots) {
    try {
      const r = git(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'], root);
      const l = r.ok ? lines(r.out) : [];
      if (l.length === 3) {
        const [top, dir, common] = l.map((x) => real(path.resolve(root, x)));
        where.push({ root, top, dir, common });
      }
    } catch { /* git failed: not shared */ }
  }
  return new Set(where.filter((w) => w.dir !== w.common || where.some((x) => x.common === w.common && x.top !== w.top)).map((w) => w.root));
}
/**
 * Every task of `day` in the projects `roots`: runs with activity that day, and the user's own commits of that day
 * outside runs, grouped per branch. A missing project is skipped and a git problem becomes a note: never throws for one
 * project. `git`: team.mjs's runner, (args, cwd) → { ok, out, err }.
 * → { projects, items, skipped: [{ root, why }], notes: [{ root, note }] }, items sorted by name, then start.
 */
export function collectReport(roots, day, { git } = {}) {
  if (typeof git !== 'function') throw new TypeError('collectReport needs { git }: the git runner of team.mjs');
  const items = []; const skipped = []; const notes = [];
  const from = day.start.getTime(); const to = day.end.getTime();
  const shared = sharedRoots((roots || []).filter((r) => !missingWhy(r)), git);
  for (const root of roots || []) {
    try {
      const why = missingWhy(root);
      if (why) { skipped.push({ root, why }); continue; }
      const cfg = loadConfig(root);
      const label = projectLabel(root, cfg);
      const runs = loadRuns(root);
      let found = { items: [], activity: new Map() };
      try { found = commitItems(root, cfg, runs, day, git, label, notes, shared.has(root)); } catch (e) {
        notes.push({ root, note: `git error: ${firstLine(e.message)}` });
      }
      for (const { id, st } of runs) {
        if (st.result === 'cancelled' && st.ended) continue; // cancelled, then resumed: running again
        // the user's own commits on the run's branch that day count as its activity too
        const marks = [...runMarks(root, id, st), ...(found.activity.get(id) || [])].filter((t) => t >= from && t < to);
        if (!marks.length) continue;
        const plan = path.join(runDir(root, id), 'PLAN.md');
        items.push({
          kind: 'run', ...label, root, status: runStatus(st, day), title: typeof st.title === 'string' && oneLine(st.title) ? oneLine(st.title) : null,
          start: Math.min(...marks), run: id, task: String(st.task || ''), pr: st.pr?.url || null,
          plan: exists(plan) ? plan : null, ship: clip(oneLine(st.ship?.message), 300) || null,
        });
      }
      items.push(...found.items);
    } catch (e) {
      notes.push({ root, note: `error: ${firstLine(e.message)}` });
    }
  }
  const key = (s) => String(s || '').toLowerCase();
  items.sort((a, b) => (key(a.name) < key(b.name) ? -1 : key(a.name) > key(b.name) ? 1 : a.start - b.start));
  return { projects: (roots || []).length, items, skipped, notes };
}

/** The text `team.mjs report` prints: data lines (L1, L2, …) for the lead, then the draft it completes. */
export function renderReport(result, day, { teamBin = TEAM_BIN } = {}) {
  const items = result?.items || []; const skipped = result?.skipped || []; const notes = result?.notes || [];
  const n = result?.projects ?? new Set([...items, ...skipped, ...notes].map((x) => x.root)).size;
  if (!n) return `NO PROJECTS: none registered on this machine. Register: node "${teamBin}" projects scan <folder…>`;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
  const out = [`REPORT DATA ${day.dmy} · local day ${day.iso} (${tz}) · projects ${n} · skipped ${skipped.length}`];
  for (const s of skipped) out.push(`SKIP ${s.root}: ${s.why} · forget it: node "${teamBin}" projects remove "${s.root}"`);
  for (const x of notes) out.push(`NOTE ${x.root}: ${x.note}`);
  const draft = [];
  items.forEach((it, i) => {
    const ln = `L${i + 1}`;
    const tag = `(${it.category}) [${it.name}]`;
    const pr = typeof it.pr === 'string' ? it.pr : it.pr?.url;
    const commits = it.commits || [];
    const push = typeof it.upstream === 'string' ? ` · ${it.pushed ? 'pushed to' : 'not pushed to'} ${it.upstream}` : '';
    const where = it.kind === 'branch'
      ? `branch ${it.branch} · ${commits.length} commit(s) · ${it.branch === it.base ? 'base branch' : `${it.merged ? 'merged' : 'not merged'} into ${it.base}`}${push}`
      : `run ${it.run}${pr ? ` · PR ${pr}` : ''}`;
    out.push(`${ln} ${tag} ${it.status} · ${where}`, `   title: ${it.title || '-'}`);
    if (it.kind === 'branch') {
      const bodies = Array.isArray(it.bodies) ? it.bodies : []; const docs = Array.isArray(it.docs) ? it.docs : [];
      out.push(`   commits: ${commits.slice(0, 8).join(' | ')}`);
      if (bodies.length) out.push(`   bodies: ${bodies.slice(0, 8).map((b) => `${b.h} ${b.text}`).join(' | ')}`);
      if (docs.length) out.push(`   docs: ${docs.slice(0, 8).map((d) => `${d.h}:${d.path}`).join(' | ')}`);
      if (bodies.length || docs.length) out.push(`   repo: ${it.root}`);
    } else {
      out.push(`   task: ${clip(oneLine(it.task), 300)}`);
      if (it.plan) out.push(`   plan: ${it.plan}`);
      if (it.ship) out.push(`   ship: ${it.ship}`);
    }
    draft.push(`- ${tag} <${ln} title> (Due date ${day.dm}, ${it.status})`);
  });
  out.push('DRAFT (replace each <Ln title>, keep everything else):', `Daily Report ${day.dm}:`);
  if (draft.length) out.push(...draft);
  else out.push(`NO ITEMS: no /team:lead run and no commit of yours on ${day.dmy} in the ${n} registered project(s)`);
  return out.join('\n');
}

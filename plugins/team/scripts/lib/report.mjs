// Daily Report (DEC-G-041, DEC-G-042, DEC-G-043): every /team:lead run and every own git commit outside a run, of one
// local day, across the projects registered on this machine (lib/projects.mjs). `team.mjs report` prints the data and
// a draft; the lead only rewrites the titles. Local time throughout: the day is [00:00, next 00:00) in the process's
// time zone, never today() (a UTC date). Git runs only through the runner passed in (team.mjs `git`: spawnSync, no
// shell) and only reads: rev-parse, config, for-each-ref, log, merge-base.
import fs from 'node:fs';
import path from 'node:path';
import { TEAM_BIN, isDir, hasTeam, teamDir, loadConfig, loadStatus, runDir, workerMetas } from './common.mjs';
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

// ---------------------------------------------------------------- labels: (Category) [Name] (DEC-G-042)
const APP_FRAMEWORKS = ['react-native', 'expo', 'capacitor', 'electron'];
const WEB_FRAMEWORKS = ['next', 'nuxt', 'sveltekit', 'react', 'vue', 'svelte', 'angular', 'vite', 'express', 'nestjs'];
function inferCategory(root, cfg) {
  let stack = cfg?.stack || detectStack(root);
  if (stack.name === 'js' && !Array.isArray(stack.frameworks)) stack = detectStack(root); // config "stack": "js" carries no frameworks
  const fw = Array.isArray(stack.frameworks) ? stack.frameworks : [];
  if (stack.name === 'flutter' || fw.some((f) => APP_FRAMEWORKS.includes(f))) return 'App';
  let names = [];
  try { names = fs.readdirSync(root); } catch { /* unreadable: no native project markers */ }
  if (names.some((n) => /\.(xcodeproj|xcworkspace)$/.test(n) || n === 'settings.gradle' || n === 'settings.gradle.kts')) return 'App';
  if (stack.name === 'js' && fw.some((f) => WEB_FRAMEWORKS.includes(f))) return 'Web';
  return 'Tool';
}
/** Label of a project's report lines: config report.category / report.name, else inferred from the stack / the folder. */
export function projectLabel(root, cfg) {
  const own = (k) => (typeof cfg?.report?.[k] === 'string' ? cfg.report[k].trim() : '');
  return { category: own('category') || inferCategory(root, cfg), name: own('name') || path.basename(root) };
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
/** Done = ended ok by the end of that day with its work in a PR (or nothing to ship); anything else is Inprogress. */
function runStatus(st, day) {
  const ended = typeof st.ended === 'string' ? Date.parse(st.ended) : NaN;
  const shipped = !!st.pr || !st.worktree || ['nothing', 'local'].includes(st.ship?.state);
  return ended < day.end.getTime() && st.result === 'done' && shipped ? 'Done' : 'Inprogress';
}

// ---------------------------------------------------------------- commits outside runs (DEC-G-041)
class GitFail extends Error {}
/**
 * The user's own commits of that day that belong to no run (`runs`: every run of the project, cancelled ones too),
 * one item per branch, and the moments (ms) of the ones made on a run's branch: activity: Map(run id → [ms]).
 * Adds a note and finds nothing when the folder is not a git repo or user.email is not set.
 */
function commitItems(root, cfg, runs, day, git, label, notes) {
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
  // branches whose tip moved that day or later; older ones cannot hold a commit of that day
  const branches = lines(run(['for-each-ref', '--format=%(refname)%09%(committerdate:unix)%09%(objectname)', 'refs/heads'])).map((l) => {
    const [ref, t, sha] = l.split('\t');
    return { ref, name: ref.replace(/^refs\/heads\//, ''), tip: Number(t) * 1000, sha };
  }).filter((b) => b.tip >= from);
  const commits = new Map(); // hash → { hash, at, subject, on: Map(branch → position in its log, 0 = tip) }
  for (const b of branches) {
    const out = run(['log', '--no-merges', `--since=${localIso(day.start)}`, '--format=%H%x1f%ae%x1f%aI%x1f%s', b.ref, '--', '.']);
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

  const remote = cfg.git?.remote || 'origin';
  let base = typeof cfg.git?.base === 'string' ? cfg.git.base : '';
  if (!base) {
    const h = git(['rev-parse', '--abbrev-ref', `${remote}/HEAD`], root);
    if (h.ok && h.out.startsWith(`${remote}/`) && h.out !== `${remote}/HEAD`) base = h.out.slice(remote.length + 1);
  }
  const has = (ref) => git(['rev-parse', '--verify', '-q', `${ref}^{commit}`], root).ok;
  if (!base) base = ['main', 'master'].find((b) => has(`refs/heads/${b}`) || has(`refs/remotes/${remote}/${b}`)) || 'main';
  const baseRefs = [`refs/heads/${base}`, `refs/remotes/${remote}/${base}`].filter(has);
  // commits of that day already in the base (local or remote), and those made straight on it (its first-parent line,
  // not brought in by a merge). No pathspec, so merges are never simplified away.
  const since = `--since=${localIso(day.start)}`;
  const inBase = new Set(baseRefs.length ? lines(run(['log', since, '--format=%H', ...baseRefs])) : []);
  const baseLine = new Set(baseRefs.length ? lines(run(['log', '--first-parent', since, '--format=%H', ...baseRefs])) : []);

  // commits that belong to a run: made on its branch, its squash-merged PR (#N), or its ship commit
  const runBranches = new Set(runs.map((r) => r.st.worktree?.branch).filter((b) => typeof b === 'string' && b));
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
  if (!left.length) return { items: [], activity };

  const mergedMemo = new Map();
  const isMerged = (b) => {
    if (!mergedMemo.has(b)) mergedMemo.set(b, baseRefs.some((t) => git(['merge-base', '--is-ancestor', `refs/heads/${b}`, t], root).ok));
    return mergedMemo.get(b);
  };
  // a commit goes to the branch other than the base (and other than a run's) it is nearest the tip of; else the base.
  // A commit made straight on the base stays with the base. One that came into the base through a merge is claimed only
  // by such a branch that is merged into the base itself, so work on the base never shows as an unmerged branch's
  // (DEC-G-041: Inprogress only while unmerged), and not by one whose tip sits on the base's first-parent line (cut from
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
  const items = [];
  for (const [b, list] of groups) {
    const merged = b === base || isMerged(b);
    list.sort((x, y) => y.at - x.at); // newest first, like git log
    items.push({
      kind: 'branch', ...label, root, status: merged ? 'Done' : 'Inprogress', title: null, start: Math.min(...list.map((c) => c.at)),
      branch: b, base, merged, commits: list.map((c) => c.subject),
    });
  }
  return { items, activity };
}

// ---------------------------------------------------------------- collect + render
function missingWhy(root) {
  if (isDir(root)) return hasTeam(root) ? null : 'no .team/ folder any more';
  const vol = /^\/Volumes\/[^/]+/.exec(String(root))?.[0];
  return vol && !isDir(vol) ? `drive not mounted? (${vol} not found)` : 'folder not found';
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
  for (const root of roots || []) {
    try {
      const why = missingWhy(root);
      if (why) { skipped.push({ root, why }); continue; }
      const cfg = loadConfig(root);
      const label = projectLabel(root, cfg);
      const runs = loadRuns(root);
      let found = { items: [], activity: new Map() };
      try { found = commitItems(root, cfg, runs, day, git, label, notes); } catch (e) {
        notes.push({ root, note: `git error: ${firstLine(e.message)}` });
      }
      for (const { id, st } of runs) {
        if (st.result === 'cancelled' && st.ended) continue; // cancelled, then resumed: running again
        // the user's own commits on the run's branch that day count as its activity too
        const marks = [...runMarks(root, id, st), ...(found.activity.get(id) || [])].filter((t) => t >= from && t < to);
        if (!marks.length) continue;
        items.push({
          kind: 'run', ...label, root, status: runStatus(st, day), title: typeof st.title === 'string' && oneLine(st.title) ? oneLine(st.title) : null,
          start: Math.min(...marks), run: id, task: String(st.task || ''), pr: st.pr?.url || null,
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
    const where = it.kind === 'branch'
      ? `branch ${it.branch} · ${commits.length} commit(s) · ${it.branch === it.base ? 'base branch' : `${it.merged ? 'merged' : 'not merged'} into ${it.base}`}`
      : `run ${it.run}${pr ? ` · PR ${pr}` : ''}`;
    out.push(`${ln} ${tag} ${it.status} · ${where}`, `   title: ${it.title || '-'}`);
    if (it.kind === 'branch') out.push(`   commits: ${commits.slice(0, 8).join(' | ')}`);
    else if (!it.title) out.push(`   task: ${clip(oneLine(it.task), 300)}`);
    draft.push(`- ${tag} ${it.title || `<${ln} title>`} (Due date ${day.dm}, ${it.status})`);
  });
  out.push('DRAFT (replace each <Ln title>, keep everything else):', `Daily Report ${day.dm}:`);
  if (draft.length) out.push(...draft);
  else out.push(`NO ITEMS: no /team:lead run and no commit of yours on ${day.dmy} in the ${n} registered project(s)`);
  return out.join('\n');
}

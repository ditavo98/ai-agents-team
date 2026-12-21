#!/usr/bin/env node
// team.mjs: the non-AI backbone of the /team:lead harness, the same on every agent host.
// Run state, questions, decisions ledger, lessons (rules), approval tokens, CLI workers, host install, lint.
// `node team.mjs help` lists every command.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  ROLES, READONLY_ROLES, TEAM_BIN, PLUGIN_ROOT, SCRIPTS_DIR, CONTRACT_PATH, DEFAULT_CONFIG, knowledgeDir, teamHomeFile,
  findProjectRoot, teamDir, hasTeam, loadConfig, currentRunId, runDir, loadStatus, saveStatus, readJSON, writeJSON,
  exists, isDir, today, nowIso, findSecret, mask, parseEntries, nextId, RULE_HEAD, DEC_HEAD, ledgerPaths, readText,
  home, userDir, saveHome, briefProblem, frontmatter, stripFrontmatter,
  workersDir, keySlug, workerMetas, extractReply, replyFields, knowledgeHome, knowledgeFix,
  worktreesDir, runWorktree, AI_TRAILER, REGENERABLE, isSecretPath, matchAny,
  resolveRun, activeRuns, bindSession, envSessionId, sessionFile,
} from './lib/common.mjs';
import {
  WORKER_HOSTS, ALL_HOSTS, detectHost, workerCommand, guardStatus, onPath, contextOutput,
  geminiExtension, codexPrompt, pointerSkill, agentsMdSnippet, writeFiles,
} from './lib/hosts.mjs';
import { runUsage } from './lib/usage.mjs';
import { STACKS, detectStack, stackDefaults, stackGuidance, stackLine } from './lib/stacks.mjs';
import { GRAPH_INSTALL, graphConfigProblem, graphDir, projectGraphDir, hasGraph, graphStatus, updateProjectGraph, graphFor, askGraph, graphGuidance } from './lib/graph.mjs';
import { projectsFile, isProject, registryProblem, listProjects, registerProject, forgetProject, scanProjects } from './lib/projects.mjs';
import { reportDay, reportConfigProblem, collectReport, renderReport } from './lib/report.mjs';

// ---------------------------------------------------------------- args
function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) { opt[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      const nxt = argv[i + 1];
      if (nxt === undefined || nxt.startsWith('--')) opt[key] = true; else { opt[key] = nxt; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}
class UsageError extends Error {}
const fail = (msg) => { throw new UsageError(msg); };
const out = (s = '') => process.stdout.write(s + '\n');

const ROOT = findProjectRoot(process.env.TEAM_PROJECT || process.cwd());
// which run this call works on (several can be active, one per manager session): see resolveRun in common.mjs.
// `--run-id <id>` on any command picks one explicitly (hosts whose shell does not know its session id).
const HINT = { sid: envSessionId(), cwd: process.cwd(), env: process.env, run: null };
const SID = HINT.sid;
const VAGUE = /^\s*(n\/?a|none|unknown|assum\w*|guess\w*|tbd|todo|-+|\?+|common sense|obvious|best practice|i think|probably)\s*$/i;

function requireTeam() { if (!hasTeam(ROOT)) fail(`No .team/ in ${ROOT}. Run: node "${TEAM_BIN}" init`); }
function requireRun() {
  requireTeam();
  const r = resolveRun(ROOT, HINT);
  const id = r.id;
  if (!id) {
    if (r.missing) fail(`Run ${r.missing} not found. Active runs: ${r.active.join(', ') || 'none'}`);
    if (r.active.length) fail(`${r.active.length} runs are active (${r.active.join(', ')}), each managed by its own session, and this session is tied to none of them. Pass --run-id <id>, or resume <id>.`);
    fail('No active run. Start one: team.mjs start "<task>"');
  }
  const st = loadStatus(ROOT, id);
  if (!st) fail(`Run ${id} has no status.json`);
  return { id, st, dir: runDir(ROOT, id) };
}
function slugify(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task';
}
function checkNoSecret(fields) {
  for (const [k, v] of Object.entries(fields)) {
    const s = findSecret(String(v || ''));
    if (s) fail(`--${k} looks like it contains a secret (${mask(s)}). Record a masked fact instead, e.g. "API key is set in .env (value not recorded)".`);
  }
}

// ---------------------------------------------------------------- setup / init
function cmdSetup({ opt }) {
  const k = opt.home ? path.resolve(String(opt.home)) : knowledgeDir();
  if (!k || !isDir(k)) fail('Pass --home <path to the ai-agents-team repo knowledge/ folder>.');
  if (!exists(path.join(k, 'RULES.md'))) fail(`${k} has no RULES.md: pass the knowledge/ folder of an ai-agents-team clone.`);
  saveHome({ knowledge: k, set_at: nowIso() });
  out(`knowledge home → ${k}\n(saved in ${teamHomeFile()})`);
  const kl = knowledgeLine(knowledgeSync());
  if (kl) out(kl);
}
const NOT_SHARED_YET = 'Only on this machine until the ai-agents-team repo is committed and pushed (ask the user; `knowledge` prints the commands).';

// ---------------------------------------------------------------- knowledge: loaded? shared with other machines?
// knowledge/ is read straight from a git clone of this repo. A lesson or global decision recorded here reaches
// other machines only after commit + push here and pull there; the team never commits it on its own (R-GIT-2).
const HISTORY_FILE = 'DESIGN-HISTORY.md';
const LEDGERS = ['RULES.md', 'DECISIONS.md', HISTORY_FILE];
function knowledgeSync() {
  const kh = knowledgeHome();
  const s = { ...kh, git: false, repo: null, changed: [], ids: [], ahead: 0, behind: 0 };
  if (!kh.ok) return s;
  const g = (...a) => spawnSync('git', ['-C', kh.dir, ...a], { encoding: 'utf8' });
  const top = g('rev-parse', '--show-toplevel');
  if (top.status !== 0) return s; // not a git clone: nothing to sync
  s.git = true; s.repo = top.stdout.trim();
  s.changed = LEDGERS.filter((f) => g('status', '--porcelain', '--', f).stdout.trim());
  const hasHead = g('rev-parse', '--verify', '--quiet', 'HEAD').status === 0;
  for (const f of s.changed) {
    const tracked = hasHead && g('ls-files', '--error-unmatch', '--', f).status === 0;
    if (f === HISTORY_FILE) { // table rows, not ### entries
      const lines = tracked ? g('diff', '-U0', 'HEAD', '--', f).stdout.split('\n').filter((l) => l.startsWith('+')).map((l) => l.slice(1))
        : readText(path.join(kh.dir, f)).split('\n');
      const rows = lines.filter((l) => HISTORY_ROW.test(l)).length;
      if (rows) s.ids.push(`DESIGN-HISTORY +${rows}`);
      continue;
    }
    const added = tracked ? g('diff', '-U0', 'HEAD', '--', f).stdout.split('\n').filter((l) => l.startsWith('+### ')).map((l) => l.slice(1)).join('\n')
      : readText(path.join(kh.dir, f));
    s.ids.push(...(added.match(/^### (R-[A-Z]+-\d+|DEC-[GP]-\d{3})\b/gm) || []).map((h) => h.slice(4)));
  }
  const up = g('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  s.upstream = up.status === 0 ? up.stdout.trim() : null;
  const count = (range) => { const r = g('rev-list', '--count', range); return r.status === 0 ? Number(r.stdout.trim()) || 0 : 0; };
  s.ahead = count('@{u}..HEAD');
  s.behind = count('HEAD..@{u}'); // as of the last fetch
  return s;
}
/** One line for `brief` when the team runs without its knowledge or this machine holds unshared lessons. */
function knowledgeLine(s) {
  if (!s.ok) return `KNOWLEDGE: MISSING (${s.problem}). Rules and global decisions are NOT loaded: tell the user now. Fix: ${knowledgeFix(TEAM_BIN)}`;
  const parts = [];
  if (s.changed.length) parts.push(`not committed: ${s.ids.length ? s.ids.join(', ') : `edits in ${s.changed.join(', ')}`}`);
  if (s.ahead) parts.push(`${s.ahead} commit(s) not pushed`);
  if (s.behind) parts.push(`${s.behind} commit(s) from other machines not pulled yet`);
  if (s.git && !s.upstream) parts.push('this clone has no upstream branch, so nothing here reaches other machines');
  return parts.length ? `KNOWLEDGE: out of sync with other machines (${parts.join('; ')}). Details: node "${TEAM_BIN}" knowledge` : null;
}
function cmdKnowledge() {
  const s = knowledgeSync();
  if (!s.ok) {
    out(`knowledge: MISSING (${s.problem})`);
    out('The team runs without its rules and global decisions until this is fixed.');
    out(`Fix: ${knowledgeFix(TEAM_BIN)}`);
    process.exitCode = 1;
    return;
  }
  const n = (f, re) => parseEntries(readText(path.join(s.dir, f)), re).length;
  out(`knowledge: ${s.dir}${s.repo ? ` (git repo ${s.repo})` : ' (not a git repo: other machines never see these changes)'}`);
  out(`rules ${n('RULES.md', RULE_HEAD)} · decisions ${n('DECISIONS.md', DEC_HEAD)}`);
  if (!s.git) return;
  if (!s.upstream) out('- this clone has no upstream branch: other machines cannot get anything from it. Clone from the shared remote, or `git push -u origin <branch>` once.');
  if (s.upstream && !s.changed.length && !s.ahead && !s.behind) { out('in sync: other machines have everything recorded here (as of the last fetch).'); return; }
  if (s.behind) out(`- ${s.behind} commit(s) from other machines not pulled yet (as of the last fetch): git -C "${s.dir}" pull --ff-only`);
  if (s.changed.length || s.ahead) {
    out(`- not on other machines yet: ${[s.changed.length ? `uncommitted ${s.ids.length ? s.ids.join(', ') : s.changed.join(', ')}` : '', s.ahead ? `${s.ahead} commit(s) not pushed` : ''].filter(Boolean).join('; ')}`);
    out('To share them (ask the user first: commit and push need their yes, R-GIT-2):');
    if (s.changed.length) {
      out(`  git -C "${s.dir}" add ${s.changed.join(' ')}`);
      out(`  git -C "${s.dir}" commit -m "knowledge: ${s.ids.length ? `add ${s.ids.join(', ')}` : 'update ledgers'}"`);
    }
    out(`  node "${TEAM_BIN}" approve push --match "${s.dir}" --quote "<the user's words>"`);
    out(`  git -C "${s.dir}" push`);
    out('Then on each other machine: git pull in its ai-agents-team clone (knowledge is read from there directly).');
  }
}

// ---------------------------------------------------------------- design history: directions picked across projects
// knowledge/DESIGN-HISTORY.md, one table row per direction the user picked (DEC-P-003). The manager adds a row after
// the user picks; designer MODE direction reads the last rows and avoids them.
const HISTORY_TABLE = '| Date | Project | Direction | Dials (V/D/M/C) | Fonts | Accent |\n|---|---|---|---|---|---|';
const HISTORY_HEAD = '# Design history\n\nWritten only via `team.mjs design-history add` (the manager, after the user picks a direction). '
  + 'designer MODE direction reads the last rows (`team.mjs design-history`) and avoids the directions of the last 3.\n\n' + HISTORY_TABLE + '\n';
const HISTORY_ROW = /^\|\s*\d{4}-\d{2}-\d{2}\s*\|/;
const historyRows = (text) => text.split('\n').filter((l) => HISTORY_ROW.test(l));
function cmdDesignHistory({ pos, opt }) {
  const kh = knowledgeHome();
  const file = kh.dir ? path.join(kh.dir, HISTORY_FILE) : null;
  if (pos[0] === 'add') {
    if (!kh.ok) fail(`knowledge missing (${kh.problem}). Fix: ${knowledgeFix(TEAM_BIN)}`);
    const usage = 'design-history add --project <name> --direction "<name>" --dials 4/3/5/4 --fonts "<display> / <body>" --accent "#RRGGBB"';
    const f = {};
    for (const k of ['project', 'direction', 'dials', 'fonts', 'accent']) {
      const v = typeof opt[k] === 'string' ? opt[k].trim() : '';
      if (!v) fail(`--${k} is required. Usage: ${usage}`);
      if (/[|\r\n]/.test(v)) fail(`--${k} must not contain "|" or a line break (it is a table cell).`);
      f[k] = v;
    }
    if (!/^(10|[1-9])(\/(10|[1-9])){3}$/.test(f.dials)) fail('--dials must be V/D/M/C, each 1-10, e.g. 4/3/5/4');
    if (!/^#[0-9A-Fa-f]{6}$/.test(f.accent)) fail('--accent must be a hex colour #RRGGBB, e.g. #D9683A');
    checkNoSecret(f);
    const text = readText(file).trim() ? readText(file) : HISTORY_HEAD;
    const date = today();
    const cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
    if (historyRows(text).some((l) => { const c = cells(l); return c[0] === date && c[1] === f.project && c[2] === f.direction; })) {
      fail(`${date} · ${f.project} · ${f.direction} is already in ${file}`);
    }
    fs.writeFileSync(file, text.replace(/\n*$/, '\n') + `| ${date} | ${f.project} | ${f.direction} | ${f.dials} | ${f.fonts} | ${f.accent} |\n`);
    out(`design history +1 → ${file}`);
    out(NOT_SHARED_YET);
    return;
  }
  if (pos.length) fail('Usage: design-history [--last N] | design-history add --project … (see help)');
  if (opt.last !== undefined && !/^[1-9]\d*$/.test(String(opt.last))) fail('--last takes a whole number ≥ 1');
  const n = opt.last === undefined ? 3 : Number(opt.last);
  if (!kh.ok) { out(`WARNING: shared knowledge missing (${kh.problem}): no design history to avoid. Fix: ${knowledgeFix(TEAM_BIN)}`); return; }
  const rows = historyRows(readText(file));
  if (!rows.length) { out('(no design history yet)'); return; }
  out(`design history: last ${Math.min(n, rows.length)} of ${rows.length}, old → new (${file})`);
  out(HISTORY_TABLE);
  for (const l of rows.slice(-n)) out(l);
}

/** Add lines to the repo's local exclude file (never .gitignore). Only when `root` is the top of its git checkout. */
function addGitExclude(root, lines) {
  if (!isGitTop(root)) return false;
  const r = git(['rev-parse', '--git-path', 'info/exclude'], root); // a linked worktree shares the main repo's exclude
  if (!r.ok) return false;
  const ex = path.resolve(root, r.out);
  const cur = readText(ex);
  const add = lines.filter((l) => !cur.split('\n').includes(l));
  if (add.length) { fs.mkdirSync(path.dirname(ex), { recursive: true }); fs.appendFileSync(ex, (cur.endsWith('\n') || !cur ? '' : '\n') + add.join('\n') + '\n'); }
  return true;
}
/** The code graph of a JS/TS project is built once, here, and kept. Says nothing on other stacks. */
function initGraph(root, cfg, stack) {
  const g = graphStatus(cfg, stack);
  if (g.on) {
    const u = updateProjectGraph(root);
    out(u.ok ? `code graph: built in ${u.seconds}s${u.size ? ` (${u.size})` : ''}, kept in .team/state/graph/project; from now on only changed files are read again`
      : `code graph: NOT built (${u.problem}). The next run tries again; until then workers search the code.`);
  } else if (g.missing) {
    out(`code graph: NOT built, ${g.why}. ASK THE USER to install it now: ${GRAPH_INSTALL}. Then run init again: it builds the graph.`);
  }
}
function cmdInit({ opt }) {
  const root = path.resolve(String(opt.root || ROOT));
  const td = teamDir(root);
  if (hasTeam(root) && !opt.force) {
    out(`.team/ already exists in ${root}. Nothing changed. (--force rewrites config.json only)`);
    if (registerProject(root, 'init')) out(`registered ${root} in ${projectsFile()} (the Daily Report reads every project listed there)`);
    const cfg = loadConfig(root);
    if (!hasGraph(projectGraphDir(root))) initGraph(root, cfg, cfg.stack || detectStack(root)); // e.g. graphify was installed after the first init
    return;
  }
  fs.mkdirSync(path.join(td, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(td, 'state'), { recursive: true });
  // the stack decides the defaults: commands, generated code to protect, secret files, test lanes (lib/stacks.mjs)
  const st = detectStack(root);
  const d = stackDefaults(root, st);
  const cfg = {
    ...DEFAULT_CONFIG, stack: st, commands: d.commands, protected_paths: d.protected_paths, secret_globs: d.secret_globs,
    lanes: { ...DEFAULT_CONFIG.lanes, ...d.lanes }, notes: d.notes,
  };
  writeJSON(path.join(td, 'config.json'), cfg);
  if (!exists(path.join(td, 'DECISIONS.md'))) {
    fs.writeFileSync(path.join(td, 'DECISIONS.md'), `# Project decisions (DEC-P)\n\nWritten only via \`team.mjs decide --scope project\`. Read before asking the user again.\nFormat and statuses: see knowledge/DECISIONS.md in the ai-agents-team repo.\n\n## Entries\n`);
  }
  if (!exists(path.join(td, 'RULES.md'))) {
    fs.writeFileSync(path.join(td, 'RULES.md'), `# Project rules (R-*)\n\nProject-only lessons. Written via \`team.mjs lesson add --scope project\`.\n\n## Entries\n`);
  }
  const excluded = addGitExclude(root, ['.team/runs/', '.team/state/', '.team/worktrees/']);
  out(`initialised ${td}`);
  out(`detected stack: ${stackLine(st)}`);
  out(`detected commands: ${JSON.stringify(Object.fromEntries(Object.entries(cfg.commands).filter(([, v]) => v)))}`);
  for (const p of cfg.protected_paths) out(`detected protected: ${p.glob} → fix via ${p.fix_via}`);
  if (cfg.secret_globs.length) out(`detected secret_globs: ${cfg.secret_globs.join(', ')}`);
  if (cfg.notes) out(`notes: ${cfg.notes}`);
  out(excluded ? 'added .team/runs/, .team/state/ and .team/worktrees/ to .git/info/exclude (local only; .gitignore untouched)' : 'not a git repo: nothing excluded');
  if (registerProject(root, 'init')) out(`registered ${root} in ${projectsFile()} (the Daily Report reads every project listed there)`);
  initGraph(root, cfg, st);
  out('CONFIRM WITH THE USER before work starts: stack, commands, protected_paths (generated/synced code), approval mode (plan|auto|phase).');
}
/** Which stack this repo is, and the config values that follow from it. Changes nothing unless --out. */
function cmdDetect({ opt }) {
  const st = detectStack(ROOT);
  const d = stackDefaults(ROOT, st);
  const proposal = {
    stack: st, commands: Object.fromEntries(Object.entries(d.commands).filter(([, v]) => v)),
    protected_paths: d.protected_paths, secret_globs: d.secret_globs, ...(Object.keys(d.lanes).length ? { lanes: d.lanes } : {}), notes: d.notes,
  };
  out(`stack: ${stackLine(st)}`);
  for (const e of d.evidence) out(`evidence: ${e}`);
  if (hasTeam(ROOT)) {
    const cur = loadConfig(ROOT).stack;
    out(cur ? `config.json has stack: ${stackLine(cur)}` : 'config.json has no stack yet (onboard detects it on the fly)');
  }
  if (opt.out && opt.out !== true) {
    writeJSON(path.resolve(String(opt.out)), proposal);
    out(`wrote ${opt.out}. Show it to the user; apply with: node "${TEAM_BIN}" config --from ${opt.out}`);
  } else out(JSON.stringify(proposal, null, 2));
}
function stackProblem(stack) {
  if (!stack) return null;
  const n = typeof stack === 'string' ? stack : stack.name;
  return STACKS.includes(n) ? null : `stack.name must be ${STACKS.join('|')} (got ${JSON.stringify(n)})`;
}

function cmdConfig({ opt }) {
  requireTeam();
  const f = path.join(teamDir(ROOT), 'config.json');
  const cfg = readJSON(f, {});
  const allowed = new Set(Object.keys(DEFAULT_CONFIG));
  let changed = [];
  if (opt.from && opt.from !== true) {
    const src = readJSON(path.resolve(String(opt.from)));
    if (!src) fail(`--from ${opt.from}: not readable JSON`);
    for (const [k, v] of Object.entries(src)) {
      if (!allowed.has(k)) continue;
      cfg[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? { ...(cfg[k] || {}), ...v } : v;
      changed.push(k);
    }
  }
  if (opt.set && opt.set !== true) {
    const s = String(opt.set);
    const eq = s.indexOf('=');
    if (eq < 1) fail('--set key=<json>   e.g. --set approval="auto"  or  --set protected_paths=[{"glob":"src/**","why":"synced","fix_via":"scripts/apply-*.mjs"}]');
    const key = s.slice(0, eq);
    if (!allowed.has(key.split('.')[0])) fail(`unknown key ${key}. Keys: ${[...allowed].join(', ')}`);
    let val; try { val = JSON.parse(s.slice(eq + 1)); } catch { val = s.slice(eq + 1); }
    const parts = key.split('.');
    let o = cfg; for (const p of parts.slice(0, -1)) { o[p] = o[p] || {}; o = o[p]; }
    o[parts[parts.length - 1]] = val;
    changed.push(key);
  }
  checkNoSecret({ config: JSON.stringify(cfg) });
  if (cfg.approval && !['plan', 'auto', 'phase'].includes(cfg.approval)) fail('approval must be plan|auto|phase');
  const sp = stackProblem(cfg.stack);
  if (sp) fail(sp);
  const wp = workersConfigProblem(cfg.workers);
  if (wp) fail(wp);
  const gp = gitConfigProblem(cfg.git) || graphConfigProblem(cfg.graph) || reportConfigProblem(cfg.report);
  if (gp) fail(gp);
  if (changed.length) { writeJSON(f, cfg); out(`config updated: ${changed.join(', ')}`); }
  out(JSON.stringify(loadConfig(ROOT), null, 2));
}

// ---------------------------------------------------------------- projects: machine-wide registry (lib/projects.mjs)
// Every project using the team on this machine, for the Daily Report (DEC-G-041). init/start add theirs; scan finds older ones.
function cmdProjects({ pos, opt }) {
  const [sub = 'list', ...args] = pos;
  const usage = 'Usage: team.mjs projects [list] | add [<path>] | remove <path> | scan <dir…> [--depth 1-8]';
  const problem = registryProblem();
  if (sub === 'list') {
    if (problem) { out(`WARNING: ${problem}`); return; }
    const list = listProjects();
    if (!list.length) { out(`no projects registered on this machine (${projectsFile()}). Add existing ones: node "${TEAM_BIN}" projects scan <folder…> [--depth 4]`); return; }
    out(`${list.length} project(s) in ${projectsFile()}`);
    for (const p of list) out(`${p.root} · ${!isDir(p.root) ? 'missing' : isProject(p.root) ? 'ok' : 'no .team/'} · via ${p.via || '?'}`);
    return;
  }
  if (!['add', 'remove', 'scan'].includes(sub)) fail(usage);
  if (problem) fail(problem);
  if (sub === 'add') {
    const p = realPath(String(args[0] || ROOT));
    if (!isProject(p)) fail(`${p} has no .team/config.json. Set the team up there first: node "${TEAM_BIN}" init --root "${p}"`);
    if (listProjects().some((x) => x.root === p)) { out(`already registered: ${p}`); return; }
    if (!registerProject(p, 'add')) fail(`could not write ${projectsFile()}`);
    out(`registered ${p}`);
    return;
  }
  if (sub === 'remove') {
    if (!args[0]) fail(usage);
    if (!forgetProject(String(args[0]))) fail(`not registered: ${args[0]}. See: node "${TEAM_BIN}" projects list`);
    out(`removed ${args[0]} from ${projectsFile()} (its files are untouched)`);
    return;
  }
  if (!args.length) fail(usage);
  const depth = opt.depth === undefined ? 4 : opt.depth === true ? NaN : Number(opt.depth);
  if (!Number.isInteger(depth) || depth < 1 || depth > 8) fail('--depth must be a whole number from 1 to 8');
  for (const d of args) if (!isDir(d)) fail(`not a folder: ${d}`);
  const r = scanProjects(args, { depth });
  out(`scan: found ${r.found.length} project(s), ${r.added.length} newly registered in ${projectsFile()}`);
  for (const p of r.added) out(`+ ${p}`);
}
/** Daily Report data of one local day across every registered project, plus the draft the lead completes (lib/report.mjs). */
function cmdReport({ opt }) {
  let day;
  try { day = reportDay(opt.date); } catch (e) { fail(e.message); }
  out(renderReport(collectReport(listProjects().map((p) => p.root), day, { git }), day, { teamBin: TEAM_BIN }));
}

// ---------------------------------------------------------------- runs
function cmdStart({ pos, opt }) {
  requireTeam();
  if (registerProject(ROOT, 'start')) out(`registered ${ROOT} in ${projectsFile()} (the Daily Report reads every project listed there)`);
  const task = pos.join(' ').trim();
  if (!task) fail('Usage: team.mjs start "<task in the user\'s words>" [--title "<2–8 word English title>"] [--host claude|gemini|codex|generic]');
  const host = opt.host && opt.host !== true ? String(opt.host) : detectHost();
  if (host && !ALL_HOSTS.includes(host)) fail(`--host ${ALL_HOSTS.join('|')}`);
  const title = opt.title === undefined ? null : runTitle(opt.title);
  // one run per manager session; more tasks in parallel = more sessions, each with its own run and worktree
  const mine = SID ? readJSON(sessionFile(SID)) : null;
  const cur = mine?.root === ROOT ? mine.run : null;
  if (cur && loadStatus(ROOT, cur) && !loadStatus(ROOT, cur).ended) {
    fail(`Run ${cur} is still active in this session. Ask the user: continue it (team.mjs resume), close it (team.mjs end --status cancelled), `
      + 'or run the new task in parallel from a new session (a new chat: /team:lead <task>).');
  }
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  fs.mkdirSync(path.join(teamDir(ROOT), 'runs'), { recursive: true });
  let id = `${stamp}-${slugify(task)}`;
  for (let n = 2; ; n++) { // parallel sessions may start the same task in the same minute: claim the folder exclusively
    try { fs.mkdirSync(runDir(ROOT, id)); break; } catch (e) { if (e.code !== 'EEXIST' || n > 99) throw e; id = `${stamp}-${slugify(task)}-${n}`; }
  }
  const dir = runDir(ROOT, id);
  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  const cfg = loadConfig(ROOT);
  fs.writeFileSync(path.join(dir, 'TASK.md'), `# Task\n\n${task}\n\n_Started ${nowIso()} · approval mode: ${opt.approval || cfg.approval}_\n`);
  const st = {
    id, task, title, created: nowIso(), host: host || null, approval: opt.approval || cfg.approval, plan_approved: false,
    phases: {}, agents: {}, next: 'clarify', decisions: [], ended: null, worktree: null,
  };
  // its own worktree + branch, so runs never mix their changes with each other or with the user's (DEC-G-038)
  const wt = !cfg.git.worktree ? { none: 'config git.worktree is false' } : opt['no-worktree'] ? { none: 'started with --no-worktree' } : setupWorktree(id, cfg, opt);
  if (wt.none) st.worktree_none = wt.none; else st.worktree = wt;
  saveStatus(ROOT, id, st);
  bindSession(SID, ROOT, id);
  HINT.run = id;
  if (st.worktree) {
    const dirty = mainCheckoutChanges();
    if (dirty.length) {
      out(`NOTE: the main checkout has ${dirty.length} uncommitted change(s) (${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ', …' : ''}): `
        + `they are NOT in this run's worktree, which starts from ${st.worktree.base}@${st.worktree.base_sha}. Tell the user; if the task builds on them, `
        + 'they commit them first and the run restarts (end --status cancelled, start again).');
    }
  } else if (cfg.git.worktree && !opt['no-worktree']) {
    out(`WARNING: no worktree for this run (${wt.none}). The team works in the main checkout, uncommitted, the old way. Tell the user.`);
  }
  if (graphStatus(cfg, cfg.stack || detectStack(ROOT)).on) {
    let g = updateProjectGraph(ROOT); // built here when `init` could not
    if (g.ok && st.worktree) { const r = graphFor(ROOT, st).update(); g = { ...r, seconds: g.seconds + r.seconds }; }
    out(g.ok ? `code graph ready (${g.seconds}s)` : `NOTE: code graph not ready (${g.problem}). Workers search the code instead; nothing else changes.`);
  }
  cmdBrief({ opt: {} });
}
function cmdResume({ pos, opt }) {
  requireTeam();
  const id = pos[0] || resolveRun(ROOT, HINT).id;
  if (!id || !loadStatus(ROOT, id)) fail('No run to resume. Runs: ' + listRuns().join(', '));
  const st = loadStatus(ROOT, id);
  if (opt.host && opt.host !== true) { if (!ALL_HOSTS.includes(String(opt.host))) fail(`--host ${ALL_HOSTS.join('|')}`); st.host = String(opt.host); }
  st.ended = null;
  if (st.worktree?.path && !isDir(st.worktree.path)) {
    git(['worktree', 'prune']);
    const r = git(['worktree', 'add', st.worktree.path, st.worktree.branch]);
    out(r.ok ? `worktree re-created at ${st.worktree.path} (branch ${st.worktree.branch})` : `WARNING: worktree ${st.worktree.path} is gone and could not be re-created: ${firstLine(r.err)}`);
  }
  saveStatus(ROOT, id, st);
  bindSession(SID, ROOT, id);
  HINT.run = id;
  cmdBrief({ opt: {} });
}
function listRuns() {
  try { return fs.readdirSync(path.join(teamDir(ROOT), 'runs')).filter((n) => isDir(runDir(ROOT, n))).sort(); } catch { return []; }
}
function cmdEnd({ opt }) {
  const { id, st } = requireRun();
  st.ended = nowIso(); st.result = opt.status || 'done';
  saveStatus(ROOT, id, st);
  if (SID && readJSON(sessionFile(SID))?.run === id) bindSession(SID, ROOT, null);
  try { if (readText(path.join(teamDir(ROOT), 'runs', 'CURRENT')).trim() === id) fs.unlinkSync(path.join(teamDir(ROOT), 'runs', 'CURRENT')); } catch { /* ignore */ } // pre-0.8 marker
  out(`run ${id} closed (${st.result}). Manager mode off for this session.`);
  const w = st.worktree;
  if (w?.path && isDir(w.path)) {
    const left = shipFiles(w.path, loadConfig(ROOT)).take.length;
    if (st.pr && !left) out(`worktree kept at ${w.path} while PR ${st.pr.url} is open (conflicts later: resume ${id}, ship again). Clean up merged ones: node "${TEAM_BIN}" worktree prune`);
    else out(`NOTE: this run's work is only in ${w.path} (branch ${w.branch}${left ? `, ${left} uncommitted change(s)` : ''}), not in a PR. Tell the user.`);
  }
  const kl = knowledgeLine(knowledgeSync());
  if (kl) out(`${kl}\nTell the user; share only on their yes.`);
}
function cmdPhase({ pos, opt }) {
  const { id, st } = requireRun();
  const [name, status] = pos;
  if (!name || !['running', 'ok', 'warn', 'fail', 'blocked', 'skipped'].includes(status)) fail('Usage: team.mjs phase <name> running|ok|warn|fail|blocked|skipped [--note "…"] [--next "…"]');
  st.phases[name] = { status, note: opt.note && opt.note !== true ? String(opt.note) : '', at: nowIso() };
  if (opt.next && opt.next !== true) { st.next = String(opt.next); st.next_at = nowIso(); }
  saveStatus(ROOT, id, st);
  out(`phase ${name} = ${status}${opt.next && opt.next !== true ? ` · next = ${st.next}` : ''}`);
}
/** A run's short English title, shown by the Daily Report (`start --title`, `set title`): one line, 1–80 characters, no secret. */
function runTitle(v) {
  const t = v === true ? '' : String(v ?? '').trim();
  if (!t) fail('title is empty: give a 2–8 word English title, e.g. "Add logout button"');
  if (/[\r\n]/.test(t)) fail('title must be one line');
  if (t.length > 80) fail(`title must be 80 characters at most (got ${t.length})`);
  checkNoSecret({ title: t });
  return t;
}
function cmdSet({ pos, opt }) {
  const { id, st } = requireRun();
  const [key, ...rest] = pos;
  if (key === 'title') {
    st.title = runTitle(rest.join(' '));
    saveStatus(ROOT, id, st);
    out(`title = ${st.title}`);
    return;
  }
  if (key === 'next' && rest.length) {
    st.next = rest.join(' '); st.next_at = nowIso();
    saveStatus(ROOT, id, st);
    out(`next = ${st.next}`);
    return;
  }
  if (key === 'size' && ['S', 'M', 'L'].includes(String(rest[0] || '').toUpperCase())) {
    st.size = String(rest[0]).toUpperCase();
    st.size_note = opt.note && opt.note !== true ? String(opt.note) : rest.slice(1).join(' ');
    saveStatus(ROOT, id, st);
    out(`size = ${st.size}${st.size_note ? ` (${st.size_note})` : ''}`);
    return;
  }
  fail('Usage: team.mjs set next "<next step>" | set size S|M|L [--note "<why>"] | set title "<2–8 word English title>"');
}
function cmdAgent({ pos }) {
  const { id, st } = requireRun();
  const [key, agentId] = pos;
  if (!key || !agentId) fail('Usage: team.mjs agent <key e.g. dev:1> <agentId>');
  st.agents[key] = agentId;
  saveStatus(ROOT, id, st);
  out(`agent ${key} = ${agentId}`);
}

// ---------------------------------------------------------------- git: one worktree + branch per run, ship = PR
// Each run works in ROOT/.team/worktrees/<run> on branch team/<run>, cut from the base branch (DEC-G-038), so runs
// never mix their changes with each other or with the user's own work in the main checkout. At the end `ship`
// commits the run, merges the latest base into it (the base wins a conflict; dev resolves it in the worktree and
// qa re-verifies), pushes the branch and opens a PR to the base (DEC-G-039). Merging the PR stays with the user.
function git(args, cwd = ROOT) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}
const gitLines = (r) => (r.ok && r.out ? r.out.split('\n').filter(Boolean) : []);
const firstLine = (s) => String(s || '').split('\n').find((l) => l.trim()) || '';
const realPath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
function isGitTop(root) {
  const top = git(['rev-parse', '--show-toplevel'], root);
  return top.ok && realPath(top.out) === realPath(root);
}
function gitConfigProblem(g) {
  if (g == null) return null;
  if (typeof g !== 'object' || Array.isArray(g)) return 'git must be an object: { "worktree", "base", "remote", "auto_pr", "copy" }';
  for (const k of ['worktree', 'auto_pr']) if (k in g && typeof g[k] !== 'boolean') return `git.${k} must be true or false`;
  for (const k of ['base', 'remote']) if (k in g && typeof g[k] !== 'string') return `git.${k} must be a string`;
  if ('copy' in g && (!Array.isArray(g.copy) || g.copy.some((p) => typeof p !== 'string' || !p || path.isAbsolute(p) || p.split(/[/\\]/).includes('..')))) {
    return 'git.copy must list paths relative to the project root (no "..", not absolute), e.g. [".env", "android/key.properties"]';
  }
  return null;
}
/** The branch a new run starts from and its PR targets: --base, config git.base, else the branch the main checkout is on. */
function baseBranch(cfg, opt = {}) {
  if (opt.base && opt.base !== true) return String(opt.base);
  if (cfg.git.base) return cfg.git.base;
  const cur = git(['symbolic-ref', '--short', '-q', 'HEAD']).out;
  if (cur) return cur;
  const remote = cfg.git.remote || 'origin';
  return git(['symbolic-ref', '--short', '-q', `refs/remotes/${remote}/HEAD`]).out.replace(`${remote}/`, '');
}
/** git-ignored local files the build needs (config git.copy): copied, never read or printed. */
function copyLocalFiles(cfg, wtPath) {
  const done = [];
  for (const rel of cfg.git.copy || []) {
    const src = path.join(ROOT, rel); const dst = path.join(wtPath, rel);
    if (!exists(src) || exists(dst)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
    done.push(rel);
  }
  return done;
}
/** Give run `id` its own worktree + branch. Returns the status.worktree record, or { none: "<why not>" }. */
function setupWorktree(id, cfg, opt = {}) {
  if (!git(['rev-parse', '--git-dir']).ok) return { none: 'not a git repo' };
  if (!isGitTop(ROOT)) return { none: '.team/ is not at the top of the git repo' };
  if (!git(['rev-parse', '--verify', '-q', 'HEAD']).ok) return { none: 'the repo has no commits yet' };
  const remote = cfg.git.remote || 'origin';
  const base = baseBranch(cfg, opt);
  if (!base) return { none: `the main checkout is on a detached HEAD: set the base branch (node "${TEAM_BIN}" config --set git.base='"main"')` };
  const baseRef = [base, `${remote}/${base}`].find((b) => git(['rev-parse', '--verify', '-q', `${b}^{commit}`]).ok);
  if (!baseRef) return { none: `base branch "${base}" not found (config git.base)` };
  const branch = `team/${id}`;
  const wtPath = path.join(worktreesDir(ROOT), id);
  addGitExclude(ROOT, ['.team/worktrees/']);
  git(['worktree', 'prune']); // forget worktrees whose folder is gone
  const add = () => (git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]).ok
    ? git(['worktree', 'add', wtPath, branch]) : git(['worktree', 'add', '--no-track', '-b', branch, wtPath, baseRef]));
  let r = add();
  if (!r.ok) { // parallel starts share one repo: once seen failing under load, so retry once (the branch may exist by now)
    sleepMs(1000);
    git(['worktree', 'prune']);
    try { fs.rmdirSync(wtPath); } catch { /* absent or not empty: left as is */ }
    r = add();
  }
  if (!r.ok) return { none: `git worktree add failed: ${r.err.split('\n').filter((l) => l.trim() && !/^(Preparing|HEAD is now)/.test(l)).join(' | ') || firstLine(r.err)}` };
  return {
    path: wtPath, branch, base, base_ref: baseRef, base_sha: git(['rev-parse', '--short', 'HEAD'], wtPath).out,
    created: nowIso(), copied: copyLocalFiles(cfg, wtPath),
  };
}
function worktreeLines(st) {
  const w = st.worktree;
  if (!w) return [`WORKTREE: none (${st.worktree_none || 'off'}): the team works in the main checkout, uncommitted`];
  return [
    `WORKTREE: ${w.path} · branch ${w.branch} from ${w.base}@${w.base_sha} → PR into ${w.base}${w.copied?.length ? ` · copied ${w.copied.join(', ')}` : ''}`,
    ...(st.pr ? [`PR: ${st.pr.url}`] : []),
    ...(st.ship?.state ? [`SHIP: ${st.ship.state}${st.ship.files?.length ? ` · ${st.ship.files.slice(0, 6).join(', ')}` : ''} (${st.ship.at})`] : []),
  ];
}
/** Uncommitted changes in the main checkout (outside .team/): they are not in a new run's worktree. */
function mainCheckoutChanges() {
  return gitLines(git(['status', '--porcelain', '--untracked-files=normal'])).map((l) => l.slice(3)).filter((f) => !/^"?\.team\//.test(f));
}

/** What `ship` commits: every change in the worktree except secrets, git.copy files, team state and untracked build output. */
function shipFiles(W, cfg) {
  const r = spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: W, encoding: 'utf8' });
  const parts = (r.stdout || '').split('\0').filter(Boolean);
  const take = new Set(); const skip = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2);
    const files = [parts[i].slice(3)];
    if (/[RC]/.test(xy[0])) files.push(parts[++i]); // rename/copy: the old path follows
    for (const f of files) {
      const why = isSecretPath(f, cfg.secret_globs) ? 'secret'
        : matchAny(f, cfg.git.copy || []) ? 'local file (git.copy)'
          : /^\.team\/(runs|state|worktrees)\//.test(f) ? 'team state'
            : xy === '??' && f.split('/').some((seg) => REGENERABLE.has(seg)) ? 'build output' : null;
      if (why) skip.push(`${f} (${why})`); else take.add(f);
    }
  }
  return { take: [...take], skip };
}
function takePushToken(what, run) {
  const f = path.join(teamDir(ROOT), 'state', 'approvals.json');
  const list = readJSON(f, []);
  const t = list.find((x) => !x.used_at && x.kind === 'push' && Date.now() - Date.parse(x.created) < 4 * 3600 * 1000
    && (!x.run || x.run === run) && (!x.match || what.includes(x.match)));
  if (!t) return null;
  t.used_at = nowIso(); t.used_by = 'manager'; t.used_cmd = what;
  writeJSON(f, list);
  return t;
}
const ghBin = () => process.env.TEAM_GH_BIN || 'gh';
function gh(args, cwd) {
  const r = spawnSync(ghBin(), args, { cwd, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim(), missing: r.error?.code === 'ENOENT' };
}
/** The last qa round that ended after `since` with ok/warn: proof the merged tree was re-verified. */
function qaSince(dir, since) {
  return workerMetas(dir).filter((m) => m.role === 'qa' && m.status === 'done' && ['ok', 'warn'].includes(m.result) && m.ended && m.ended > since)
    .sort((a, b) => a.ended.localeCompare(b.ended)).pop() || null;
}
function prBody(st, dir, target, W) {
  const w = st.worktree;
  const commits = gitLines(git(['log', '--no-merges', '--format=- %s', `${target}..HEAD`], W));
  const stat = git(['diff', '--stat', `${target}...HEAD`], W).out;
  const qa = qaSince(dir, '');
  return [
    st.task.trim(), '',
    `Run \`${st.id}\` · branch \`${w.branch}\` → \`${w.base}\``, '',
    '## Commits', ...(commits.length ? commits : ['- (merge only)']), '',
    '## Files', '```', stat || '(none)', '```',
    ...(qa ? ['', '## Kiểm thử', `- ${qa.key}: ${qa.result}${qa.summary ? `: ${qa.summary}` : ''}`] : []), '',
  ].join('\n');
}

function cmdShip({ opt }) {
  if (process.env.TEAM_ROLE) fail('ship is the manager\'s: workers never commit or push (G2).');
  const { id, st, dir } = requireRun();
  const cfg = loadConfig(ROOT);
  const w = st.worktree;
  if (!w?.path || !isDir(w.path)) {
    fail(`run ${id} has no worktree (${st.worktree_none || 'started with --no-worktree'}): its changes are in the main checkout, uncommitted. Commit there only when the user asks (R-GIT-2).`);
  }
  const W = w.path;
  const prev = st.ship || {};
  const save = (ship) => { st.ship = { ...prev, ...ship, at: nowIso() }; saveStatus(ROOT, id, st); };
  const message = String(opt.message && opt.message !== true ? opt.message : prev.message || '').trim();
  if (message && AI_TRAILER.test(message)) fail('the commit message has an AI attribution trailer (DEC-G-001). Remove it.');
  const shipNote = path.join(dir, 'ship.md');

  // 0. a merge left by an earlier ship: dev has resolved it in the worktree (no markers left), qa has re-verified
  const merging = git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], W).ok;
  if (merging) {
    const unmerged = gitLines(git(['diff', '--name-only', '--diff-filter=U'], W));
    const marked = unmerged.filter((f) => /^(<<<<<<<|>>>>>>>) /m.test(readText(path.join(W, f))));
    if (marked.length) {
      out('SHIP: conflict');
      out(`Conflict markers are still in: ${marked.join(', ')} (${W}). dev MODE merge resolves them (details: ${shipNote}); then qa re-verifies; then ship again.`);
      return;
    }
  }
  if (['conflict', 'verify'].includes(prev.state)) {
    const qa = qaSince(dir, prev.at);
    const quote = String(opt.quote && opt.quote !== true ? opt.quote : '').trim();
    if (!qa && !(opt['qa-skipped'] && quote.length > 1)) {
      fail(`qa has not re-verified the worktree since the ${prev.state === 'conflict' ? 'conflict' : 'base merge'} (${prev.at}). `
        + 'Dispatch qa MODE verify on the worktree (the run\'s ACCEPT) first, then ship again. '
        + 'Only the user can waive it: --qa-skipped --quote "<their words>".');
    }
    out(qa ? `re-verified by ${qa.key} (${qa.result}) at ${qa.ended}` : `qa re-verify waived by the user: "${quote}"`);
  }

  // 1. commit the run's work (and finish the merge)
  const { take, skip } = shipFiles(W, cfg);
  if (skip.length) out(`not committed: ${skip.join(', ')}`);
  if (take.length || merging) {
    if (!merging && !message) fail('--message "<commit message in the repo\'s style, no AI trailer>" is required: there are changes to commit.');
    for (let i = 0; i < take.length; i += 200) {
      const a = git(['add', '-A', '--', ...take.slice(i, i + 200)], W);
      if (!a.ok) fail(`git add failed: ${firstLine(a.err)}`);
    }
    const c = merging ? git(['commit', '--no-edit'], W) : git(['commit', '-m', message], W);
    if (!c.ok) fail(`git commit failed in ${W} (a hook?): ${c.err.split('\n').slice(-6).join(' | ') || firstLine(c.out)}`);
    out(merging ? `merge completed: ${git(['rev-parse', '--short', 'HEAD'], W).out}` : `committed ${take.length} file(s): ${git(['log', '-1', '--format=%h %s'], W).out}`);
  }

  // 2. bring in the latest base (the base wins a conflict, DEC-G-039). Fetch and push run from the main checkout:
  // refs are shared by every worktree, and a relative remote URL (../repo.git) means the main checkout's parent.
  const remote = cfg.git.remote || 'origin';
  const hasRemote = git(['remote', 'get-url', remote]).ok;
  let target = w.base;
  if (hasRemote) {
    let f = git(['fetch', '--quiet', remote, w.base]);
    if (!f.ok && /lock/i.test(f.err)) { sleepMs(1500); f = git(['fetch', '--quiet', remote, w.base]); } // a parallel run fetching
    if (f.ok) target = `${remote}/${w.base}`;
    else out(`fetch ${remote} ${w.base} failed (${firstLine(f.err)}): merging the local ${w.base}`);
  }
  const incoming = gitLines(git(['rev-list', `HEAD..${target}`], W));
  if (incoming.length) {
    const mb = git(['merge-base', 'HEAD', target], W).out;
    const theirs = new Set(gitLines(git(['diff', '--name-only', mb, target], W)));
    const overlap = gitLines(git(['diff', '--name-only', mb, 'HEAD'], W)).filter((f) => theirs.has(f));
    const m = git(['merge', '--no-edit', target], W);
    if (!m.ok) {
      const conflicts = gitLines(git(['diff', '--name-only', '--diff-filter=U'], W));
      if (!conflicts.length) fail(`git merge ${target} failed in ${W}: ${firstLine(m.err) || firstLine(m.out)}`);
      fs.writeFileSync(shipNote, [
        `# Ship: conflict with ${target}`, '',
        `Worktree: ${W} (branch ${w.branch}), merge of ${target} in progress.`,
        `The base wins (DEC-G-039): keep the base side's code, re-apply on top of it only what this run needs.`, '',
        '## Conflicted files', ...conflicts.map((f) => `- ${f}`), '',
        `## Base commits touching them (${mb.slice(0, 7)}..${target})`,
        ...gitLines(git(['log', '--format=- %h %s (%an)', `${mb}..${target}`, '--', ...conflicts], W)), '',
      ].join('\n'));
      save({ state: 'conflict', message, target, files: conflicts });
      out('SHIP: conflict');
      out(`${incoming.length} new commit(s) on ${target} conflict with this run in: ${conflicts.join(', ')}`);
      out(`The merge is left in progress in ${W}. Details: ${shipNote}`);
      out('Next: dev MODE merge (base side wins, re-apply the feature on top; files above; no staging) → qa MODE verify on the worktree'
        + ' (the run\'s ACCEPT; + reviewer when the change has logic) → ship again.');
      return;
    }
    if (overlap.length) {
      save({ state: 'verify', message, target, files: overlap });
      out('SHIP: needs-verify');
      out(`Merged ${incoming.length} new commit(s) from ${target} cleanly, but they change files this run changed too: ${overlap.join(', ')}.`);
      out('Next: qa MODE verify on the worktree (the run\'s ACCEPT) → ship again (it pushes only after that qa round).');
      return;
    }
    out(`merged ${incoming.length} new commit(s) from ${target} (no file in common with this run)`);
  }

  // 3. push the run's branch and open the PR
  const ahead = gitLines(git(['rev-list', `${target}..HEAD`], W)).length;
  if (!ahead) { save({ state: 'nothing', message, target, files: [] }); out(`SHIP: nothing (branch ${w.branch} has no commits beyond ${target})`); return; }
  if (!hasRemote) {
    save({ state: 'local', message, target, files: [] });
    out(`SHIP: local-only (no remote "${remote}"): ${ahead} commit(s) on ${w.branch}, not pushed. Tell the user.`);
    return;
  }
  const what = `ship ${w.branch} → ${remote}/${w.base}`;
  if (!cfg.git.auto_pr && !takePushToken(what, id)) {
    save({ state: 'approval', message, target, files: [] });
    out('SHIP: approval-needed');
    out(`git.auto_pr is off: ask the user to push ${w.branch} and open a PR into ${w.base}, then: node "${TEAM_BIN}" approve push --match "${w.branch}" --quote "<their words>" and ship again.`);
    return;
  }
  const p = git(['push', '-u', remote, `${w.branch}:${w.branch}`]);
  if (!p.ok) fail(`git push ${remote} ${w.branch} failed: ${p.err.split('\n').slice(-4).join(' | ')}`);
  out(`pushed ${w.branch} to ${remote} (${ahead} commit(s) ahead of ${target})`);
  const found = gh(['pr', 'list', '--head', w.branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url // ""'], W);
  let url = found.ok ? firstLine(found.out) : '';
  if (!url && !found.missing) {
    const title = String(opt.title && opt.title !== true ? opt.title : firstLine(message) || firstLine(st.task)).slice(0, 120);
    let bodyFile = opt['body-file'] && opt['body-file'] !== true ? path.resolve(String(opt['body-file'])) : '';
    if (!bodyFile) { bodyFile = path.join(dir, 'pr-body.md'); fs.writeFileSync(bodyFile, prBody(st, dir, target, W)); }
    if (AI_TRAILER.test(title + '\n' + readText(bodyFile))) fail(`the PR title or body (${bodyFile}) has an AI attribution line (DEC-G-001). Remove it.`);
    const c = gh(['pr', 'create', '--base', w.base, '--head', w.branch, '--title', title, '--body-file', bodyFile], W);
    if (c.ok) url = c.out.split('\n').map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l)).pop() || firstLine(c.out);
    else out(`gh pr create failed: ${firstLine(c.err)}`);
  }
  if (!url) {
    save({ state: 'pushed', message, target, files: [] });
    out(`SHIP: pushed (no PR${found.missing ? ': gh is not installed' : ''}). Open it on the git host: ${w.branch} → ${w.base}. Tell the user.`);
    return;
  }
  st.pr = { url, branch: w.branch, base: w.base, at: nowIso() };
  save({ state: 'done', message, target, files: [], commit: git(['rev-parse', '--short', 'HEAD'], W).out });
  out(`SHIP: done · PR ${url}`);
}

function cmdWorktree({ pos, opt }) {
  requireTeam();
  const sub = pos[0] || 'show';
  const runsWithTree = () => {
    let names = [];
    try { names = fs.readdirSync(worktreesDir(ROOT)).filter((n) => isDir(path.join(worktreesDir(ROOT), n))).sort(); } catch { /* none */ }
    return names.map((n) => ({ id: n, path: path.join(worktreesDir(ROOT), n), st: loadStatus(ROOT, n) }));
  };
  if (sub === 'show') {
    const id = currentRunId(ROOT, HINT);
    const st = id ? loadStatus(ROOT, id) : null;
    if (!st) { out('No active run.'); return; }
    for (const l of worktreeLines(st)) out(l);
    if (st.worktree?.path && isDir(st.worktree.path)) out(`changes not committed yet: ${shipFiles(st.worktree.path, loadConfig(ROOT)).take.length}`);
    return;
  }
  if (sub === 'list') {
    const list = runsWithTree();
    if (!list.length) { out('no run worktrees'); return; }
    for (const r of list) {
      const dirty = gitLines(git(['status', '--porcelain'], r.path)).length;
      out(`${r.id} · ${r.st?.worktree?.branch || git(['branch', '--show-current'], r.path).out || '?'} · ${r.st?.ended ? `ended (${r.st.result})` : 'active'}`
        + ` · ${dirty ? `${dirty} uncommitted` : 'clean'}${r.st?.pr ? ` · PR ${r.st.pr.url}` : ''}`);
    }
    return;
  }
  if (sub === 'prune') {
    // only worktrees of ended runs that are clean and whose PR is merged (gh) or whose branch is already in the base
    const remote = loadConfig(ROOT).git.remote || 'origin';
    for (const r of runsWithTree()) {
      const w = r.st?.worktree;
      const keep = (why) => out(`kept ${r.id}: ${why}`);
      if (!r.st?.ended) { keep('run still active'); continue; }
      if (gitLines(git(['status', '--porcelain'], r.path)).length || git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], r.path).ok) { keep('uncommitted changes or a merge in progress'); continue; }
      let merged = false;
      if (r.st.pr?.url) { const v = gh(['pr', 'view', r.st.pr.url, '--json', 'state', '--jq', '.state'], r.path); merged = v.ok && v.out === 'MERGED'; }
      if (!merged && w?.branch && w?.base) {
        if (git(['remote', 'get-url', remote]).ok) git(['fetch', '--quiet', remote, w.base]);
        merged = [`${remote}/${w.base}`, w.base].some((b) => git(['merge-base', '--is-ancestor', w.branch, b]).ok);
      }
      if (!merged) { keep(r.st.pr?.url ? `PR not merged (${r.st.pr.url})` : 'branch not merged into the base'); continue; }
      if (opt['dry-run']) { out(`would remove ${r.path}${w?.branch ? ` and branch ${w.branch}` : ''}`); continue; }
      const rm = git(['worktree', 'remove', r.path]);
      if (!rm.ok) { keep(`git worktree remove: ${firstLine(rm.err)}`); continue; }
      fs.rmSync(graphDir(ROOT, r.id), { recursive: true, force: true }); // the run's copy; the project's graph stays
      const bd = w?.branch ? git(['branch', '-d', w.branch]) : { ok: true };
      out(`removed ${r.path}${w?.branch ? (bd.ok ? ` and branch ${w.branch}` : ` (branch ${w.branch} kept: ${firstLine(bd.err)})`) : ''}`);
    }
    return;
  }
  fail('Usage: team.mjs worktree [show] | list | prune [--dry-run]');
}

// ---------------------------------------------------------------- code graph (JS/TS projects with graphify; lib/graph.mjs)
const GRAPH_OPTS = { query: ['budget', 'depth'], explain: [], affected: ['depth'], path: [] };
function cmdGraph({ pos, opt }) {
  requireTeam();
  const r = resolveRun(ROOT, HINT);
  if (!r.id && (r.missing || r.active.length)) requireRun(); // several runs: never answer from another one's code
  const [sub = 'status', ...words] = pos;
  const cfg = loadConfig(ROOT);
  const g = graphStatus(cfg, cfg.stack || detectStack(ROOT));
  const { dir, codeRoot, update } = graphFor(ROOT, r.id ? loadStatus(ROOT, r.id) : null);
  if (sub === 'status') {
    out(g.on ? `code graph: on · ${hasGraph(dir) ? dir : 'built at the first question'}` : `code graph: off (${g.why})${g.missing ? `. The user installs it: ${GRAPH_INSTALL}` : ''}`);
    return;
  }
  const allowed = GRAPH_OPTS[sub];
  const usage = 'Usage: graph query "<words>" [--budget 2000] [--depth 2] | explain "<Name>" | affected "<Name>" [--depth 2] | path "<A>" "<B>" | status';
  if (!allowed) fail(usage);
  if (sub === 'path' ? words.length !== 2 : !words.length) fail(usage);
  if (!g.on) fail(`no code graph here: ${g.why}. Search the code instead (grep).`);
  const flags = [];
  for (const [k, v] of Object.entries(opt)) {
    if (k === 'run-id') continue;
    if (!allowed.includes(k)) fail(`graph ${sub} does not take --${k}. ${usage}`);
    if (!/^[1-9]\d*$/.test(String(v))) fail(`--${k} takes a whole number ≥ 1`);
    flags.push(`--${k}`, String(v));
  }
  const u = update(); // the code changes during a run: never answer from an old graph without saying so
  if (!u.ok && !hasGraph(dir)) fail(`code graph not built (${u.problem}). Search the code instead (grep).`);
  if (!u.ok) out(`WARNING: graph not refreshed (${u.problem}): it may miss this run's latest edits.`);
  const a = askGraph(dir, codeRoot, [sub, ...(sub === 'path' ? words : [words.join(' ')]), ...flags]);
  if (!a.ok) fail(`graphify ${sub} failed: ${a.text}. Search the code instead (grep).`);
  out(a.text);
}

// ---------------------------------------------------------------- brief
function openQuestions(dir) {
  const qs = readText(path.join(dir, 'questions.jsonl')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const ans = readJSON(path.join(dir, 'answers.json'), {});
  return { qs, ans, open: qs.filter((q) => !ans[q.id]) };
}
function cmdBrief({ opt }) {
  if (!hasTeam(ROOT)) { if (!opt['if-active']) out(`No .team/ in ${ROOT}.`); return; }
  if (opt.hook && !process.stdin.isTTY) { // a hook gets its session id on stdin
    try { const sid = JSON.parse(fs.readFileSync(0, 'utf8') || '{}').session_id; if (sid) HINT.sid = sid; } catch { /* none */ }
  }
  const r = resolveRun(ROOT, HINT);
  const id = r.id;
  const st = id ? loadStatus(ROOT, id) : null;
  if (!st || st.ended) {
    if (opt['if-active']) return;
    out(!id && r.active.length > 1 ? `No run tied to this session. Active runs (one per session): ${r.active.join(', ')}. resume <id> to take one over.` : 'No active run.');
    return;
  }
  const dir = runDir(ROOT, id);
  const { open } = openQuestions(dir);
  const phases = Object.entries(st.phases).map(([k, v]) => `${k}=${v.status}${v.note ? ` (${v.note.slice(0, 60)})` : ''}`).join(' · ') || '(none yet)';
  const cfg = loadConfig(ROOT);
  const mapped = Object.entries(cfg.workers || {}).filter(([, v]) => v).map(([k, v]) => `${k}→${v}`).join(' ');
  const metas = workerMetas(dir);
  // for a finished Claude subagent: its context size and how long it has been idle. Its cache lives ~5 minutes,
  // so a SendMessage within that window is cheap; later its whole context is written to cache again (§3 of the playbook).
  const idleMin = (m) => Math.max(0, Math.round((Date.now() - Date.parse(m.ended)) / 60000));
  const warmth = (m) => (m.native && m.status === 'done' && m.ended
    ? ` ctx=${m.ctx ? `${Math.round(m.ctx / 1000)}k` : '?'} idle=${idleMin(m)}m${idleMin(m) < 5 ? ' (cache warm)' : ''}` : '');
  const runs = metas.map((m) => `${m.key}=${m.status}${m.result && m.status !== 'running' ? `(${m.result})` : ''}`
    + `${(m.rounds || 1) > 1 ? ` round ${m.rounds}` : ''}${m.agentId ? ` id=${m.agentId}` : ''}${warmth(m)}`).join(' · ');
  const manual = Object.entries(st.agents).filter(([k]) => !metas.some((m) => m.key === k)).map(([k, v]) => `${k}=${v}`).join(' ');
  const last = metas.filter((m) => m.status !== 'running' && m.ended && m.next).sort((a, b) => a.ended.localeCompare(b.ended)).pop();
  const native = !st.host || st.host === 'claude' ? 'Claude subagents team:*' : `team.mjs worker via ${st.host}`;
  const lines = [
    `[team] active run ${id}`,
    `TEAM_BIN: ${TEAM_BIN}`,
    `HOST: ${st.host || '-'} · PLAYBOOK: node "${TEAM_BIN}" playbook --host ${st.host || 'claude'}`,
    `WORKERS: ${mapped ? `${mapped} (others: ${native})` : native}`,
    `STACK: ${stackLine(cfg.stack || detectStack(ROOT))}${cfg.stack ? '' : ' (detected now; not in config.json)'}`,
    `TASK: ${st.task.split('\n')[0].slice(0, 200)}`,
    `RUN: ${dir}`,
    ...worktreeLines(st),
    `APPROVAL: ${st.approval} · plan approved: ${st.plan_approved ? `yes ("${(st.plan_approved_quote || '').slice(0, 60)}")` : 'no'}`
      + ` · SIZE: ${st.size ? `${st.size}${st.size_note ? ` (${st.size_note.slice(0, 80)})` : ''}` : 'not set'}`,
    `PHASES: ${phases}`,
    `RUNS: ${runs || '-'}`,
    ...(manual ? [`AGENTS: ${manual}`] : []),
    `NEXT: ${st.next || '-'}${last && (!st.next_at || last.ended > st.next_at) ? ` · last reply ${last.key} (${last.result}) says: ${last.next}` : ''}`,
    `OPEN QUESTIONS: ${open.map((q) => `${q.id}(${q.agent}): ${q.q.slice(0, 80)}`).join(' | ') || '-'}`,
    `DECISIONS THIS RUN: ${st.decisions.join(', ') || '-'}`,
    ...((others) => (others.length ? [`OTHER RUNS ACTIVE (their own sessions and worktrees; not yours): ${others.join(', ')}`] : []))(activeRuns(ROOT).filter((x) => x !== id)),
  ];
  const kl = knowledgeLine(knowledgeSync());
  if (kl) lines.push(kl);
  if (opt.hook) lines.push('If this session is the team manager, keep following the /team:lead playbook. Do not re-read files to rebuild state; this brief is the state.');
  out(opt.hook && opt.host === 'gemini' ? contextOutput('gemini', 'SessionStart', lines.join('\n')) : lines.join('\n'));
}
function cmdBriefTemplate({ pos }) {
  const role = pos[0];
  if (!ROLES.includes(role)) fail(`Usage: team.mjs brief-template <${ROLES.join('|')}>`);
  const id = currentRunId(ROOT, HINT);
  const dir = id ? runDir(ROOT, id) : '<run dir>';
  const wt = runWorktree(ROOT, HINT);
  const limits = {
    architect: `may write ${dir}/PLAN.md, ${dir}/notes/, ${dir}/config-proposal.* only`,
    dev: 'may edit: <files/dirs of this subtask>; nothing else',
    qa: `may write tests (config lanes.qa) and ${dir}/qa/; logs → ${dir}/logs/`,
    designer: `may write ${dir}/design/ only`,
    reviewer: `may write ${dir}/review/ only`,
    security: `may write ${dir}/security/ only`,
  }[role];
  out([
    `TASK: <the ONE job of this call, in one or two lines>`,
    `ROLE: ${role}   MODE: <mode if the role has modes>`,
    `RUN: ${dir}`,
    `TEAM: ${TEAM_BIN}`,
    ...(wt ? [`CODE ROOT: ${wt} (this run's git worktree: read, edit and run project commands only there)`] : []),
    `INPUTS: <paths/ids only: node "${TEAM_BIN}" plan S2 (never the whole PLAN.md), src/foo.ts:40-90, Q3 answer, DEC-P-004>`,
    `CONTEXT: <facts the worker cannot find itself, ≤5 lines; never paste file contents>`,
    `DECISIONS: <DEC ids that apply, or none>`,
    `LIMITS: ${limits}; at most <N> attempts`,
    `ACCEPT: <checkable acceptance criteria>`,
    `CONFIRMED_BY_USER: <none | action id the user approved>`,
    `Start with: node "${TEAM_BIN}" onboard --role ${role}  — then reply with the §R block.`,
  ].join('\n'));
}

// ---------------------------------------------------------------- plan: each reader gets only its part
// PLAN.md is written once and read by many workers; each pays for it on every turn. A worker needs the
// shared sections and its own subtask; the manager needs the summary, owners, risks and open points.
const PLAN_MANAGER_ONLY = /^##\s+(Tóm tắt|Summary|Câu hỏi mở|Open questions|Manager tự quyết|Cần bạn quyết)/i;
const PLAN_FOR_MANAGER = /^##\s+(Tóm tắt|Summary|Rủi ro|Risks|Câu hỏi mở|Open questions|Manager tự quyết|Cần bạn quyết)/i;
function planBlocks(text) {
  const blocks = [];
  let cur = { level: 0, head: '', sub: null, lines: [] };
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    const m = !fence && /^(#{1,3})\s+(.*)$/.exec(line);
    const sub = m && m[1].length === 3 ? /^(S\d+)\b/i.exec(m[2])?.[1]?.toUpperCase() : null;
    if (m && (m[1].length < 3 || sub)) {
      blocks.push(cur);
      cur = { level: m[1].length, head: line, sub, lines: [line] };
    } else cur.lines.push(line);
  }
  blocks.push(cur);
  return blocks.filter((b) => b.lines.join('').trim());
}
function cmdPlan({ pos, opt }) {
  const { dir } = requireRun();
  const file = path.join(dir, 'PLAN.md');
  const text = readText(file);
  if (!text.trim()) fail(`No PLAN.md yet in ${dir}.`);
  const blocks = planBlocks(text);
  const subs = blocks.filter((b) => b.sub).map((b) => b.sub);
  const show = (b) => out(b.lines.join('\n').replace(/\n+$/, ''));
  if (opt.summary) {
    for (const b of blocks) {
      if (b.level === 1) show(b);
      else if (b.level === 2 && PLAN_FOR_MANAGER.test(b.head)) show(b);
      else if (b.sub) {
        out(b.head);
        for (const l of b.lines.slice(1)) if (/^\s*-\s*\**(Owner|Depends|Parallel|Needs new secret)/i.test(l)) out(l);
      }
    }
    out(`\n(${subs.length} subtasks; full plan ${text.split('\n').length} lines: ${file})`);
    return;
  }
  const asked = opt.all ? [...subs] : pos.join(',').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!asked.length && !opt.all) fail('Usage: team.mjs plan <S1[,S2…]> (a worker\'s part) | plan --all (every subtask: reviewer, security) | plan --summary (the manager\'s view)');
  const missing = asked.filter((s) => !subs.includes(s));
  if (missing.length) fail(`${missing.join(', ')} not in PLAN.md (has: ${subs.join(', ') || 'no subtasks'})`);
  // a subtask that builds on another needs to see it: follow "Depends on: S1, S3" (transitively).
  // "Parallel-safe with: …" often shares the line (after "-" or "·"), so stop there; "S1–S5" is a range.
  const want = [...asked];
  for (let i = 0; i < want.length; i++) {
    const line = blocks.find((x) => x.sub === want[i]).lines.find((l) => /Depends on:/i.test(l)) || '';
    const part = /Depends on:(.*?)(?=Parallel|$)/i.exec(line)?.[1] || '';
    for (const m of part.matchAll(/\bS(\d+)(?:\s*[–—-]\s*S?(\d+))?/gi)) {
      const [a, b] = [Number(m[1]), Number(m[2] || m[1])];
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) {
        const id = `S${n}`;
        if (subs.includes(id) && !want.includes(id)) want.push(id);
      }
    }
  }
  const added = want.filter((s) => !asked.includes(s));
  let inSubtasks = false;
  for (const b of blocks) {
    if (b.level === 1) { show(b); continue; }
    if (b.level === 2) {
      inSubtasks = /^##\s+Subtasks/i.test(b.head);
      if (inSubtasks) out(`\n${b.head}`);
      else if (!PLAN_MANAGER_ONLY.test(b.head)) show(b);
      continue;
    }
    if (b.sub && want.includes(b.sub)) show(b);
  }
  if (opt.all) { out(`\n(all ${subs.length} subtasks; manager-only sections left out; full plan: ${file})`); return; }
  out(`\n(${added.length ? `included because ${asked.join(', ')} depends on them: ${added.join(', ')}; ` : ''}`
    + `other subtasks: ${subs.filter((s) => !want.includes(s)).join(', ') || 'none'}; full plan: ${file})`);
}

// ---------------------------------------------------------------- usage: tokens of a run (Claude transcripts)
function cmdUsage({ pos, opt }) {
  requireTeam();
  const id = pos[0] || currentRunId(ROOT, HINT) || listRuns().pop();
  const st = id ? loadStatus(ROOT, id) : null;
  if (!st) fail(`No run found${pos[0] ? `: ${pos[0]}` : ''}. Runs: ${listRuns().join(', ') || '-'}`);
  const { rows, total } = runUsage(ROOT, runDir(ROOT, id), st);
  if (!rows.length) { out(`No Claude Code transcript found for run ${id} (CLI workers on gemini/codex are not counted).`); return; }
  const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const usd = (n) => `$${n < 10 ? n.toFixed(3) : n.toFixed(2)}`;
  const pct = (n) => `${Math.round((n / (total.usd || 1)) * 100)}%`;
  const workers = rows.filter((r) => r.role !== 'manager');
  const wTurns = workers.reduce((s, r) => s + r.turns, 0);
  const perTurn = wTurns ? (workers.reduce((s, r) => s + r.calls, 0) / wTurns).toFixed(1) : '-';
  const byRole = {};
  for (const r of rows) byRole[r.role] = (byRole[r.role] || 0) + r.usd;
  const roles = Object.entries(byRole).sort((a, b) => b[1] - a[1]).map(([r, w]) => `${r} ${pct(w)}`).join(' · ');
  const missed = rows.filter((r) => r.misses).map((r) => `${r.key}×${r.misses}`).join(', ');
  if (opt.short) {
    out(`${usd(total.usd)} at list price · ${total.turns} turns (workers ${perTurn} tool calls/turn) · ${roles}${total.misses ? ` · cache misses ${total.misses}` : ''}${total.graph ? ` · graph questions ${total.graph}` : ''}`);
    return;
  }
  out(`Token usage of run ${id} (Claude Code transcripts; CLI workers on gemini/codex are not counted)`);
  out(`${'agent'.padEnd(22)} ${'model'.padEnd(16)} ${'turns'.padStart(5)} ${'calls/turn'.padStart(10)} ${'max ctx'.padStart(8)} ${'cache read'.padStart(10)} ${'cache write'.padStart(11)} ${'output'.padStart(7)} ${'cost'.padStart(8)} ${'%'.padStart(4)}`);
  for (const r of rows) {
    out(`${r.key.slice(0, 22).padEnd(22)} ${String(r.model || '-').replace(/^claude-/, '').slice(0, 16).padEnd(16)} ${String(r.turns).padStart(5)} ${(r.turns ? (r.calls / r.turns).toFixed(1) : '-').padStart(10)} ${k(r.maxCtx).padStart(8)} ${k(r.cacheRead).padStart(10)} ${k(r.cacheWrite).padStart(11)} ${k(r.output).padStart(7)} ${usd(r.usd).padStart(8)} ${pct(r.usd).padStart(4)}`);
  }
  out(`total: ${total.turns} turns · ${usd(total.usd)} at list price (output ${pct(total.usdOut)} · cache read ${pct(total.usdRead)} · cache write ${pct(total.usdWrite)} · uncached input ${pct(total.usdIn)})`);
  out(`by role: ${roles}`);
  out(`cache: writes ${k(total.cacheWrite - total.cacheWrite1h)} at 5-minute TTL, ${k(total.cacheWrite1h)} at 1-hour TTL · cache misses: ${total.misses}${missed ? ` (${missed}: a turn re-wrote its whole context, usually after a pause over the TTL)` : ''}`);
  if (total.graph) out(`code graph: ${total.graph} question(s) (${rows.filter((r) => r.graph).map((r) => `${r.key} ${r.graph}`).join(' · ')})`);
  out('Prices: list $/MTok in lib/usage.mjs (cache read 0.05× input on Opus/Sonnet 5.5, write 1.25× at 5-minute TTL, 2× at 1-hour TTL). On a subscription this maps to usage limits, not dollars.');
  if (!total.priced) out('note: some models are not in the price table; they were priced as Opus 5.5.');
  if (wTurns && Number(perTurn) < 1.5) out(`hint: workers average ${perTurn} tool calls per turn; every turn re-sends the whole context. Batch reads (CONTRACT §11).`);
}

// ---------------------------------------------------------------- questions / answers
function cmdQuestion({ pos, opt }) {
  const { dir } = requireRun();
  if (pos[0] !== 'add') fail('Usage: team.mjs question add --id Q1 --agent dev --q "…" --options "A (recommended)|B" --why "…"');
  for (const k of ['id', 'agent', 'q']) if (!opt[k]) fail(`--${k} is required`);
  checkNoSecret({ q: opt.q, why: opt.why });
  const { qs, ans } = openQuestions(dir);
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
  if (ans[opt.id]) { out(`ANSWERED ${opt.id}: ${ans[opt.id].a} (by ${ans[opt.id].by}${ans[opt.id].source ? `, ${ans[opt.id].source}` : ''})`); return; }
  const dup = qs.find((q) => norm(q.q) === norm(opt.q) && ans[q.id]);
  if (dup) { out(`ANSWERED ${dup.id} (same question): ${ans[dup.id].a}`); return; }
  fs.appendFileSync(path.join(dir, 'questions.jsonl'), JSON.stringify({ id: opt.id, agent: opt.agent, q: opt.q, options: opt.options || '', why: opt.why || '', at: nowIso() }) + '\n');
  out(`OPEN ${opt.id}`);
}
function cmdAnswer({ pos, opt }) {
  const { dir } = requireRun();
  const qid = pos[0];
  if (!qid || !opt.a || !['user', 'manager'].includes(opt.by)) fail('Usage: team.mjs answer <qid> --by user|manager --a "…" [--source "…"] (manager needs --source)');
  if (opt.by === 'manager' && (!opt.source || VAGUE.test(String(opt.source)) || String(opt.source).length < 6)) {
    fail('A manager answer needs an anchored --source: DEC id, file:line, config line, an earlier user answer, or "cmd: … → …". Otherwise ask the user.');
  }
  checkNoSecret({ a: opt.a });
  const ans = readJSON(path.join(dir, 'answers.json'), {});
  ans[qid] = { a: opt.a, by: opt.by, source: opt.source || '', at: nowIso() };
  writeJSON(path.join(dir, 'answers.json'), ans);
  out(`answered ${qid} (by ${opt.by})`);
}

// ---------------------------------------------------------------- approvals
const APPROVAL_KINDS = ['plan', 'push', 'outward', 'deps', 'tools', 'delete'];
function cmdApprove({ pos, opt }) {
  requireTeam();
  const kind = pos[0];
  if (!APPROVAL_KINDS.includes(kind)) fail(`Usage: team.mjs approve <${APPROVAL_KINDS.join('|')}> --quote "<the user's words>" [--match "<distinct part of the command>"]`);
  const quote = String(opt.quote || '').trim();
  if (quote.length < 2 || opt.quote === true) fail('--quote is required: the user\'s own words approving this. Never approve on the user\'s behalf.');
  if (kind === 'plan') {
    const { id, st } = requireRun();
    st.plan_approved = true; st.plan_approved_quote = quote; st.plan_approved_at = nowIso();
    saveStatus(ROOT, id, st);
    out(`plan approved for ${id}: "${quote}"`);
    return;
  }
  const f = path.join(teamDir(ROOT), 'state', 'approvals.json');
  const list = readJSON(f, []);
  const tok = { id: `A${list.length + 1}`, kind, match: opt.match && opt.match !== true ? String(opt.match) : '', quote, run: currentRunId(ROOT, HINT), created: nowIso(), used_at: null };
  list.push(tok);
  writeJSON(f, list);
  out(`approval ${tok.id}: ${kind}${tok.match ? ` matching "${tok.match}"` : ''}. One use, valid 4h.`);
}
function cmdApprovals() {
  requireTeam();
  const list = readJSON(path.join(teamDir(ROOT), 'state', 'approvals.json'), []);
  if (!list.length) { out('no approvals'); return; }
  for (const t of list) out(`${t.id} ${t.kind}${t.match ? ` "${t.match}"` : ''} · ${t.used_at ? `used ${t.used_at} by ${t.used_by}` : 'unused'} · "${t.quote}"`);
}

// ---------------------------------------------------------------- decisions
function decisionFile(scope) {
  const lp = ledgerPaths(ROOT);
  if (scope === 'global') { if (!lp.globalDecisions) fail('Knowledge home not set. Run: team.mjs setup --home <ai-agents-team repo>/knowledge'); return lp.globalDecisions; }
  if (scope === 'project') { requireTeam(); return lp.projectDecisions; }
  fail('--scope global|project');
}
function validSource(src, by) {
  const s = String(src || '').trim();
  if (s.length < 6 || VAGUE.test(s)) return false;
  if (by === 'user') return /["“”'「].{2,}["“”'」]/.test(s); // must quote the user's words
  return /(\w[\w./-]*:\d+|DEC-[GP]-\d{3}|R-[A-Z]+-\d+|cmd:|https?:\/\/|["“].{2,}["”]|\/[\w.-]+\/[\w.-]+)/.test(s);
}
function cmdDecide({ opt }) {
  const scope = opt.scope || 'project';
  for (const k of ['topic', 'decision', 'why', 'how', 'source', 'by']) if (!opt[k] || opt[k] === true) fail(`--${k} is required`);
  if (!['user', 'manager'].includes(opt.by)) fail('--by user|manager');
  if (!/^[a-z0-9-]+$/.test(opt.topic)) fail('--topic must be a slug: git, ux, release, arch, testing, i18n …');
  if (!validSource(opt.source, opt.by)) {
    fail(opt.by === 'user'
      ? '--source must quote the user\'s words, e.g. \'"chạy đi" (2026-12-02 chat)\'.'
      : '--source must be anchored: file:line, DEC/R id, "cmd: … → …", URL, or a quoted user answer. No guesses.');
  }
  checkNoSecret({ decision: opt.decision, why: opt.why, how: opt.how, source: opt.source });
  // optional: which roles' onboarding lists it, and which rules already state it (onboard skips it then)
  const roles = opt.roles && opt.roles !== true ? listField(opt.roles) : [];
  const okRoles = ['all', 'manager', ...ROLES];
  if (roles.some((r) => !okRoles.includes(r))) fail(`--roles from: ${okRoles.join(', ')}`);
  const covered = opt['covered-by'] && opt['covered-by'] !== true ? listField(opt['covered-by']) : [];
  const ruleIds = new Set(loadRules().map((e) => e.m?.[1]));
  const unknown = covered.filter((r) => !ruleIds.has(r));
  if (unknown.length) fail(`--covered-by: unknown rule(s) ${unknown.join(', ')}`);
  const file = decisionFile(scope);
  const text = readText(file);
  const entries = parseEntries(text, DEC_HEAD);
  const prefix = scope === 'global' ? 'DEC-G-' : 'DEC-P-';
  const id = nextId(entries, prefix, 3);
  const status = opt.by === 'user' ? 'active' : 'unconfirmed-default';
  let body = text;
  if (opt.supersedes) {
    const old = String(opt.supersedes);
    const re = new RegExp(`(### ${old.replace(/[-]/g, '\\-')} [^\\n]*\\n(?:(?!### )[\\s\\S])*?\\*\\*Status:\\*\\*) [^\\n]*`);
    if (!re.test(body)) fail(`--supersedes ${old}: not found in ${file}`);
    body = body.replace(re, `$1 superseded-by ${id}`);
  }
  const entry = [
    `### ${id} · ${today()} · ${opt.topic} · scope: ${scope}`,
    `**Decision:** ${opt.decision}`,
    `**Why:** ${opt.why}`,
    `**How to apply:** ${opt.how}`,
    `**Source:** ${opt.source}${opt.by === 'manager' ? ' (manager default)' : ''}`,
    ...(roles.length ? [`**Roles:** ${roles.join(', ')}`] : []),
    ...(covered.length ? [`**Covered by:** ${covered.join(', ')}`] : []),
    `**Status:** ${status}`,
    '',
  ].join('\n');
  fs.writeFileSync(file, body.replace(/\n*$/, '\n\n') + entry);
  const id0 = currentRunId(ROOT, HINT);
  if (id0 && hasTeam(ROOT)) { const st = loadStatus(ROOT, id0); if (st) { st.decisions.push(id); saveStatus(ROOT, id0, st); } }
  out(`${id} recorded (${status}) → ${file}`);
  if (scope === 'global') out(NOT_SHARED_YET);
}
function loadDecisions(scopes) {
  const lp = ledgerPaths(ROOT);
  const all = [];
  for (const [scope, f] of [['global', lp.globalDecisions], ['project', lp.projectDecisions]]) {
    if (!scopes.includes(scope) || !f) continue;
    for (const e of parseEntries(readText(f), DEC_HEAD)) all.push({ ...e, file: f });
  }
  return all;
}
function cmdDecisions({ opt }) {
  const scopes = opt.scope && opt.scope !== 'all' ? [opt.scope] : ['global', 'project'];
  let list = loadDecisions(scopes);
  if (opt.status) list = list.filter((e) => (e.fields.status || '').startsWith(opt.status));
  else list = list.filter((e) => !(e.fields.status || '').startsWith('superseded'));
  if (opt.run) { const st = requireRun().st; list = list.filter((e) => st.decisions.includes(e.m?.[1])); }
  if (opt.grep && opt.grep !== true) { const re = new RegExp(String(opt.grep), 'i'); list = list.filter((e) => re.test(e.raw.join('\n'))); }
  const kh = knowledgeHome();
  if (!kh.ok && scopes.includes('global')) out(`WARNING: global decisions not loaded: ${kh.problem}. Fix: ${knowledgeFix(TEAM_BIN)}`);
  if (!list.length) { out('(no matching decisions)'); return; }
  for (const e of list) {
    if (opt.full) { out(e.raw.join('\n').trim()); out(''); continue; }
    const [, id, , topic] = e.m || [];
    out(`${id || '??'} [${e.fields.status || '?'}] ${topic || '?'}: ${(e.fields.decision || '').slice(0, 150)}`);
  }
}

// ---------------------------------------------------------------- rules / lessons
function loadRules() {
  const lp = ledgerPaths(ROOT);
  const all = [];
  for (const [scope, f] of [['global', lp.globalRules], ['project', lp.projectRules]]) {
    if (!f) continue;
    for (const e of parseEntries(readText(f), RULE_HEAD)) all.push({ ...e, scope, file: f });
  }
  return all;
}
function rulesFor(role) {
  return loadRules().filter((e) => {
    if (!role) return true;
    const roles = (e.m?.[2] || '').split(',').map((s) => s.trim());
    return roles.includes('all') || roles.includes(role);
  });
}
function cmdRules({ opt }) {
  const role = opt.role && opt.role !== true ? String(opt.role) : (opt.manager ? 'manager' : null);
  const list = rulesFor(role);
  if (!list.length) { out('(no rules found: is the knowledge home set? team.mjs setup)'); return; }
  for (const e of list) {
    if (opt.full) { out(e.raw.join('\n').trim()); out(''); } else out(`${e.m?.[1]}: ${e.fields.rule || ''}`);
  }
}
function cmdLesson({ pos, opt }) {
  if (pos[0] !== 'add') fail('Usage: team.mjs lesson add --scope global|project --group SCOPE|GIT|VERIFY|ASK|SAFETY|COMM|TOOL|… --roles all|dev,qa --rule "…" --why "…" --source "…"');
  for (const k of ['group', 'roles', 'rule', 'why', 'source']) if (!opt[k] || opt[k] === true) fail(`--${k} is required`);
  const group = String(opt.group).toUpperCase();
  if (!/^[A-Z]+$/.test(group)) fail('--group must be letters only');
  const roles = String(opt.roles).split(',').map((s) => s.trim());
  const okRoles = ['all', 'manager', ...ROLES];
  if (roles.some((r) => !okRoles.includes(r))) fail(`--roles from: ${okRoles.join(', ')}`);
  if (!validSource(opt.source, /["“]/.test(opt.source) ? 'user' : 'manager')) fail('--source must quote the user\'s words or point to a file/commit/incident.');
  checkNoSecret({ rule: opt.rule, why: opt.why, source: opt.source });
  const scope = opt.scope || 'global';
  const lp = ledgerPaths(ROOT);
  const file = scope === 'global' ? lp.globalRules : (requireTeam(), lp.projectRules);
  if (!file) fail('Knowledge home not set. Run: team.mjs setup');
  const text = readText(file);
  const entries = parseEntries(text, RULE_HEAD);
  const dupe = entries.find((e) => (e.fields.rule || '').toLowerCase() === String(opt.rule).toLowerCase());
  if (dupe) fail(`Same rule already exists: ${dupe.m?.[1]}`);
  const id = nextId(entries, `R-${group}-`);
  const entry = [`### ${id} · roles: ${roles.join(', ')}`, `**Rule:** ${opt.rule}`, `**Why:** ${opt.why} (${today()})`, `**Source:** ${opt.source}`, ''].join('\n');
  fs.writeFileSync(file, text.replace(/\n*$/, '\n\n') + entry);
  out(`${id} added → ${file}`);
  if (scope === 'global') out(NOT_SHARED_YET);
}

// ---------------------------------------------------------------- onboard (worker's first call)
function cmdOnboard({ opt }) {
  const role = String(opt.role || '');
  if (!ROLES.includes(role)) fail(`Usage: team.mjs onboard --role <${ROLES.join('|')}>`);
  // Every worker pays for this text on every turn, so nothing is printed twice: rules the CONTRACT
  // cites by id are stated there, and decisions restating a rule in force (Covered by) are skipped.
  const contract = readText(CONTRACT_PATH).trim();
  const inContract = new Set(contract.match(/\bR-[A-Z]+-\d+\b/g) || []);
  const rules = rulesFor(role);
  const kh = knowledgeHome();
  out(contract);
  if (!kh.ok) {
    out(`\n## WARNING: shared knowledge missing (${kh.problem})`);
    out('The team rules and global decisions are NOT loaded. Follow the CONTRACT, and end with STATUS: warn');
    out('with "thiếu knowledge (RULES/DECISIONS)" in SUMMARY so the manager tells the user.');
  }
  out(`\n## Rules that apply to you (${role}): cite by id. Rules cited in the CONTRACT are not repeated.`);
  for (const e of rules.filter((x) => !inContract.has(x.m?.[1]))) out(`- ${e.m?.[1]}: ${e.fields.rule || ''}`);
  const cfg = loadConfig(ROOT);
  if (hasTeam(ROOT)) {
    out('\n## Project config (.team/config.json)');
    out(`root: ${ROOT}`);
    const wt = runWorktree(ROOT, HINT);
    if (wt) {
      const w = loadStatus(ROOT, currentRunId(ROOT, HINT))?.worktree || {};
      out(`code root: ${wt}  ← this run's git worktree (branch ${w.branch}, PR into ${w.base})`);
      out(`  Read, edit and build ONLY here: absolute paths under it; commands as \`cd "${wt}" && <cmd>\`; git as \`git -C "${wt}" diff\`.`);
      out(`  ${ROOT} itself is the main checkout (the user's tree): the guard refuses project files there (G5). Never stage or commit: the manager ships the branch.`);
    }
    out(`commands: ${Object.entries(cfg.commands).filter(([, v]) => v).map(([k, v]) => `${k}=\`${v}\``).join(' · ') || '(none set: ask)'}`);
    out(`protected (never hand-edit): ${(cfg.protected_paths || []).map((p) => (typeof p === 'string' ? p : `${p.glob}${p.fix_via ? ` → fix via ${p.fix_via}` : ''}`)).join(' · ') || '(none)'}`);
    if (role === 'qa') out(`your write lane: ${(cfg.lanes.qa || []).join(', ')} + .team/runs/**`);
    if (role === 'designer') out(`your write lane: .team/runs/**/design/** ${(cfg.lanes.designer || []).join(', ')}`);
    if (role === 'designer') {
      const kit = path.join(PLUGIN_ROOT, 'design-kit');
      const files = isDir(kit) ? fs.readdirSync(kit).filter((f) => f.endsWith('.md')).sort() : [];
      out(`design kit: ${kit} (${files.join(', ') || 'missing'}). Read them; if your host cannot read outside the project, use cat. History: node "${TEAM_BIN}" design-history`);
    }
    if (cfg.notes) out(`notes: ${cfg.notes}`);
  }
  // how this team works on THIS stack (Flutter, JS, …): one section, from lib/stacks.mjs
  const st = cfg.stack || detectStack(ROOT);
  const guide = stackGuidance(st, role, cfg);
  if (guide.length) {
    out(`\n## Stack: ${guide[0]}`);
    for (const l of guide.slice(1)) out(l);
    if (graphStatus(cfg, st).on && currentRunId(ROOT, HINT)) for (const l of graphGuidance(role, TEAM_BIN)) out(`- ${l}`);
  }
  out('\n## Decisions for your role (do not re-ask; cite the id)');
  const inForce = new Set([...rules.map((e) => e.m?.[1]), ...inContract]);
  const decs = loadDecisions(['global', 'project']).filter((e) => !(e.fields.status || '').startsWith('superseded'));
  const mine = decs.filter((e) => decisionFor(e, role, inForce));
  for (const e of mine) out(`- ${e.m?.[1]} [${e.fields.status}] ${e.m?.[3]}: ${(e.fields.decision || '').slice(0, 140)}`);
  if (!kh.ok) out('- (global decisions not loaded: see WARNING above)');
  else if (!mine.length) out('- (none beyond the rules above)');
  const other = decs.length - mine.length;
  out(`\n${other ? `${other} more decisions are for other roles or restate the rules above. ` : ''}`
    + `Before asking: node "${TEAM_BIN}" decisions --grep <word> [--full] · rule details: rules --role ${role} --full`);
}
function listField(v) { return String(v || '').split(',').map((s) => s.trim()).filter(Boolean); }
/** Does a decision belong in this role's onboarding? `**Roles:**` limits it; `**Covered by:**` names the rules restating it. */
function decisionFor(e, role, rulesInForce) {
  const roles = listField(e.fields.roles);
  if (roles.length && !roles.includes('all') && !roles.includes(role)) return false;
  const covered = (e.fields['covered by'] || '').match(/\bR-[A-Z]+-\d+\b/g) || [];
  return !(covered.length && covered.every((r) => rulesInForce.has(r)));
}

// ---------------------------------------------------------------- CLI workers (any host)
// A worker runs as a headless agent CLI (claude -p / gemini -p / codex exec) with TEAM_ROLE set, so the
// host's guard hooks treat it as that role. Files per worker: RUN/workers/<key>.{brief.md,json,log,reply.md}.
function workersConfigProblem(w) {
  if (!w) return null;
  if (typeof w !== 'object' || Array.isArray(w)) return 'workers must be an object: { "<role>|default": "claude|gemini|codex" }';
  for (const [k, v] of Object.entries(w)) {
    if (!['default', ...ROLES].includes(k)) return `workers.${k}: unknown role (${['default', ...ROLES].join(', ')})`;
    if (v && !WORKER_HOSTS.includes(v)) return `workers.${k}: "${v}" is not a worker host (${WORKER_HOSTS.join(', ')})`;
  }
  return null;
}
function isAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function refreshMeta(m) {
  if (m.status === 'running' && m.pid && !isAlive(m.pid)) {
    m.status = 'died'; m.ended = nowIso();
    const { file, ...rest } = m; writeJSON(file, rest);
  }
  return m;
}
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function roleSpec(role) {
  const text = readText(path.join(PLUGIN_ROOT, 'agents', `${role}.md`));
  const fm = frontmatter(text) || {};
  return {
    body: stripFrontmatter(text).trim(),
    tools: (fm.tools || '').split(',').map((x) => x.trim()).filter(Boolean),
    model: fm.model && fm.model !== 'inherit' ? fm.model : '', // Claude model alias from the agent file (e.g. sonnet)
  };
}
function workerPrompt(role, host, brief) {
  return [
    `You are a worker on the AI team, started headless by the manager through team.mjs worker (host: ${host}).`,
    'Nobody can answer you during this run: when you need a decision, stop and return STATUS: blocked + QUESTION.',
    '',
    roleSpec(role).body,
    '',
    '## Brief from the manager',
    brief.trim(),
  ].join('\n');
}
const tail = (t, n) => String(t || '').trim().split('\n').slice(-n).join('\n');

function cmdWorker({ pos, opt }) {
  const { id, st, dir } = requireRun();
  const role = pos[0];
  if (!ROLES.includes(role)) fail(`Usage: team.mjs worker <${ROLES.join('|')}> --brief-file <path> [--key dev:S1] [--host ${WORKER_HOSTS.join('|')}] [--bg] [--model m]`);
  const cfg = loadConfig(ROOT);
  const host = [opt.host !== true && opt.host, cfg.workers?.[role], cfg.workers?.default, st.host, detectHost()].find(Boolean);
  if (!WORKER_HOSTS.includes(host)) {
    fail(`No CLI to run ${role}${host ? ` ("${host}" cannot run workers headless)` : ''}. Pass --host ${WORKER_HOSTS.join('|')} or set config workers.${role} / workers.default.`);
  }
  let brief = '';
  if (opt['brief-file'] && opt['brief-file'] !== true) {
    brief = readText(path.resolve(String(opt['brief-file'])));
    if (!brief.trim()) fail(`--brief-file ${opt['brief-file']}: empty or unreadable`);
  } else if (opt.brief && opt.brief !== true) brief = String(opt.brief);
  else fail(`Pass the brief: --brief-file <path> (or --brief "<text>"). Skeleton: node "${TEAM_BIN}" brief-template ${role}`);
  const problem = briefProblem(brief, role, cfg, st);
  if (problem) fail(`[team guard G10] ${problem}`);
  const guard = guardStatus(host);
  if (guard === 'no' && !opt.unguarded) {
    fail(`The team guard is not installed for ${host} on this machine, so a headless ${host} worker would run without G2–G8. `
      + `Install it (node "${TEAM_BIN}" install ${host}), or pass --unguarded only after the user agrees.`);
  }
  const key = opt.key && opt.key !== true ? String(opt.key) : `${role}-${Date.now().toString(36)}`;
  const slug = keySlug(key);
  const wd = workersDir(dir);
  fs.mkdirSync(wd, { recursive: true });
  const briefFile = path.join(wd, `${slug}.brief.md`);
  if (path.resolve(String(opt['brief-file'] || '')) !== briefFile) fs.writeFileSync(briefFile, brief.trim() + '\n');
  const metaFile = path.join(wd, `${slug}.json`);
  const prev = readJSON(metaFile);
  if (!opt.child && prev?.status === 'running' && prev.pid && isAlive(prev.pid)) fail(`${key} is still running (pid ${prev.pid}). wait for it or kill it first.`);
  const meta = { key, role, host, guard, started: nowIso(), status: 'running' };
  if (!opt.child) { st.agents[key] = `${host}:${slug}`; saveStatus(ROOT, id, st); }

  if (opt.bg) {
    const args = [TEAM_BIN, 'worker', role, '--host', host, '--key', key, '--brief-file', briefFile, '--child', '--run-id', id];
    if (opt.model && opt.model !== true) args.push('--model', String(opt.model));
    if (opt.unguarded) args.push('--unguarded');
    const child = spawn(process.execPath, args, { cwd: ROOT, detached: true, stdio: 'ignore', env: { ...process.env, TEAM_PROJECT: ROOT } });
    child.unref();
    writeJSON(metaFile, { ...meta, pid: child.pid });
    out(`started ${key} (${role} via ${host}, guard: ${guard}) in the background, pid ${child.pid}`);
    out(`next: node "${TEAM_BIN}" wait ${key}    stop: node "${TEAM_BIN}" kill ${key}`);
    return;
  }

  writeJSON(metaFile, { ...meta, pid: process.pid });
  const lastFile = path.join(wd, `${slug}.last.md`);
  try { fs.unlinkSync(lastFile); } catch { /* none yet */ }
  const spec = roleSpec(role);
  const [bin, args] = workerCommand(host, {
    prompt: workerPrompt(role, host, brief), role, readOnly: READONLY_ROLES.includes(role), tools: spec.tools,
    lastFile, model: opt.model && opt.model !== true ? opt.model : (host === 'claude' ? spec.model : ''),
  });
  const r = spawnSync(bin, args, {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, TEAM_ROLE: role, TEAM_RUN: dir, TEAM_WORKER: key, TEAM_HOST: host, TEAM_PROJECT: ROOT },
  });
  const log = path.join(wd, `${slug}.log`);
  const shown = args.map((a) => (a.length > 120 ? `<prompt ${a.length} chars>` : a)).join(' ');
  fs.writeFileSync(log, `$ ${bin} ${shown}\n\n--- stdout\n${r.stdout || ''}\n--- stderr\n${r.stderr || ''}\n`);
  let result; let replyText;
  if (r.error) {
    result = 'error';
    replyText = r.error.code === 'ENOENT'
      ? `${bin} is not installed or not on PATH (set TEAM_${host.toUpperCase()}_BIN to its full path).`
      : `${bin}: ${r.error.message}`;
  } else {
    const last = readText(lastFile) || r.stdout || '';
    const reply = extractReply(last);
    result = reply ? /STATUS:\s*(\w+)/.exec(reply)[1] : 'no-reply';
    replyText = reply || `(the worker did not end with the §R block) last lines:\n${tail(last || r.stderr, 15)}`;
  }
  fs.writeFileSync(path.join(wd, `${slug}.reply.md`), replyText + '\n');
  const { next, summary } = replyFields(result === 'error' ? '' : replyText);
  writeJSON(metaFile, { ...meta, pid: process.pid, status: 'done', result, exit: r.status, next, summary, ended: nowIso() });
  out(`worker ${key} (${role} via ${host}) finished: ${result} (exit ${r.status})`);
  out(replyText);
  out(`log: ${log}`);
}

function cmdWait({ pos, opt }) {
  const { dir } = requireRun();
  const limit = Math.max(1, Number(opt.timeout) || 480) * 1000;
  const all = workerMetas(dir);
  const startRunning = all.filter((m) => !m.native && refreshMeta(m).status === 'running').map((m) => m.key);
  const keys = pos.length ? pos : startRunning;
  for (const k of keys) {
    const m = all.find((x) => x.key === k);
    if (!m) fail(`unknown worker ${k}. List: node "${TEAM_BIN}" workers`);
    if (m.native) fail(`${k} is a Claude subagent: its reply comes back to you as the Agent result; \`brief\` shows its status.`);
  }
  if (!keys.length) { out('no running workers'); return; }
  const t0 = Date.now();
  let metas;
  for (;;) {
    metas = workerMetas(dir).filter((m) => keys.includes(m.key)).map(refreshMeta);
    if (!metas.some((m) => m.status === 'running') || Date.now() - t0 >= limit) break;
    sleepMs(Math.min(3000, Math.max(200, limit - (Date.now() - t0))));
  }
  for (const m of metas) {
    if (m.status === 'running') { out(`… ${m.key} (${m.role} via ${m.host}) still running since ${m.started}. Run wait again.`); continue; }
    out(`## ${m.key} (${m.role} via ${m.host}): ${m.status}${m.result ? ` · ${m.result}` : ''}`);
    out(readText(path.join(workersDir(dir), `${keySlug(m.key)}.reply.md`)).trim() || '(no reply file)');
    out('');
  }
}
function cmdWorkers() {
  const { dir } = requireRun();
  const metas = workerMetas(dir).map(refreshMeta);
  if (!metas.length) { out('no workers recorded in this run'); return; }
  for (const m of metas) {
    const how = m.native ? `subagent ${m.agentId || '?'}` : `via ${m.host} (guard ${m.guard})`;
    out(`${m.key} · ${m.role} ${how} · ${m.status}${m.result ? ` ${m.result}` : ''} · ${m.started}${m.ended ? ` → ${m.ended}` : ''}`);
  }
}
function cmdKill({ pos, opt }) {
  const { dir } = requireRun();
  if (!pos.length && !opt.all) fail('Usage: team.mjs kill <key…> | --all');
  const metas = workerMetas(dir).map(refreshMeta).filter((m) => m.status === 'running' && m.pid && (opt.all || pos.includes(m.key)));
  if (!metas.length) { out('nothing running to stop (Claude subagents: use TaskStop)'); return; }
  for (const m of metas) {
    try { process.kill(-m.pid, 'SIGTERM'); } catch { try { process.kill(m.pid, 'SIGTERM'); } catch { /* gone */ } }
    const { file, ...rest } = m;
    writeJSON(file, { ...rest, status: 'killed', ended: nowIso() });
    out(`stopped ${m.key} (pid ${m.pid})`);
  }
}

// ---------------------------------------------------------------- playbook + install (other hosts)
function cmdPlaybook({ pos, opt }) {
  const host = opt.host && opt.host !== true ? String(opt.host) : (detectHost() || 'generic');
  if (!ALL_HOSTS.includes(host)) fail(`--host ${ALL_HOSTS.join('|')}`);
  const skill = stripFrontmatter(readText(path.join(PLUGIN_ROOT, 'skills', 'lead', 'SKILL.md'))).trim();
  const clis = WORKER_HOSTS.map((h) => `${h} ${onPath(process.env[`TEAM_${h.toUpperCase()}_BIN`] || h) ? `(installed, guard: ${guardStatus(h)})` : '(not installed)'}`).join(' · ');
  out(`TEAM_BIN: ${TEAM_BIN}`);
  out(`HOST: ${host}`);
  if (host !== 'claude') {
    out(`You run on ${host}: use the "other hosts" column of the host table below.`);
    out(`Start runs with: node "${TEAM_BIN}" start "<task>" --host ${host} --title "<2–8 word English title>"`);
    out(`Worker CLIs on this machine: ${clis}`);
    if (!WORKER_HOSTS.includes(host)) out('Your host cannot run workers headless: set config workers.default to an installed CLI above (ask the user which).');
  }
  out('');
  out(skill.replace('$ARGUMENTS', pos.join(' ').trim() || "(see the user's message)"));
}

function cmdInstall({ pos, opt }) {
  const target = pos[0];
  const teamBin = TEAM_BIN;
  const guardBin = path.join(SCRIPTS_DIR, 'guard.mjs');
  const version = readJSON(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'))?.version || '0.0.0';
  const outDir = (def) => path.resolve(opt.out && opt.out !== true ? String(opt.out) : def);
  const ours = (f) => !exists(f) || readText(f).includes('ai-agents-team') || opt.force;
  switch (target) {
    case 'claude': {
      const repo = path.resolve(PLUGIN_ROOT, '..', '..');
      out('Run these in a terminal (the plugin lives in this repo):');
      out(`claude plugin marketplace add "${repo}"`);
      out('claude plugin install team@ai-agents-team');
      out(`node "${teamBin}" setup --home "${path.join(repo, 'knowledge')}"`);
      out('Then open a new Claude Code session (or reload the VS Code window).');
      return;
    }
    case 'gemini': {
      const dir = outDir(path.join(userDir(), 'hosts', 'gemini'));
      if (!ours(path.join(dir, 'gemini-extension.json'))) fail(`${dir} holds another extension. Use --out or --force.`);
      writeFiles(dir, geminiExtension({ teamBin, guardBin, version }));
      saveHome({ gemini_extension: dir });
      out(`wrote the Gemini CLI extension → ${dir}`);
      out(`next: gemini extensions link "${dir}"   then restart gemini; /team:lead <task>`);
      out('Check: /extensions lists ai-agents-team and /hooks lists team-guard. No team-guard → the guard is off: tell the user.');
      return;
    }
    case 'codex': {
      const dir = outDir(path.join(process.env.CODEX_HOME || path.join(home(), '.codex'), 'prompts'));
      const f = path.join(dir, 'team-lead.md');
      if (!ours(f)) fail(`${f} exists and is not ours. Use --out or --force.`);
      writeFiles(dir, { 'team-lead.md': codexPrompt({ teamBin }) });
      out(`wrote ${f}  → in Codex: /prompts:team-lead <task>`);
      out('Codex has no hooks: G2–G8 are not enforced there. Codex workers rely on its sandbox (read-only roles run read-only).');
      out('Optional, add to AGENTS.md so Codex also recognises "team lead: …" in plain chat:');
      out(agentsMdSnippet({ teamBin, host: 'codex' }));
      return;
    }
    case 'skill': {
      if (!opt.out || opt.out === true) fail('Usage: team.mjs install skill --out <skills folder> [--host gemini|codex|generic]   e.g. --out ~/.codex/skills');
      const host = opt.host && opt.host !== true ? String(opt.host) : 'generic';
      if (!ALL_HOSTS.includes(host)) fail(`--host ${ALL_HOSTS.join('|')}`);
      const dir = path.join(outDir(''), 'team-lead');
      if (!ours(path.join(dir, 'SKILL.md'))) fail(`${dir}/SKILL.md exists and is not ours. Use --force.`);
      writeFiles(dir, { 'SKILL.md': pointerSkill({ teamBin, host }) });
      out(`wrote ${path.join(dir, 'SKILL.md')} (skill "team-lead", host ${host})`);
      return;
    }
    case 'agents-md': {
      const host = opt.host && opt.host !== true ? String(opt.host) : 'generic';
      out(agentsMdSnippet({ teamBin, host }));
      return;
    }
    default:
      fail('Usage: team.mjs install claude | gemini [--out DIR] | codex [--out DIR] | skill --out DIR [--host H] | agents-md [--host H]');
  }
}

// ---------------------------------------------------------------- lint
function lintLedger(file, kind, problems, ruleIds = new Set()) {
  if (!file || !exists(file)) return 0;
  const text = readText(file);
  const re = kind === 'rules' ? RULE_HEAD : DEC_HEAD;
  const entries = parseEntries(text, re);
  const ids = new Map();
  const rel = file;
  for (const e of entries) {
    const where = `${rel}:${e.line}`;
    if (!e.m) { problems.push(['error', where, `bad heading: "${e.head}"`]); continue; }
    const id = e.m[1];
    if (ids.has(id)) problems.push(['error', where, `duplicate id ${id} (also line ${ids.get(id)})`]);
    ids.set(id, e.line);
    const need = kind === 'rules' ? ['rule', 'why', 'source'] : ['decision', 'why', 'how to apply', 'source', 'status'];
    for (const f of need) if (!e.fields[f]) problems.push(['error', where, `${id}: missing **${f[0].toUpperCase() + f.slice(1)}:**`]);
    if (kind === 'decisions') {
      const st = e.fields.status || '';
      if (st && !/^(active|unconfirmed-default|superseded-by DEC-[GP]-\d{3})$/.test(st)) problems.push(['error', where, `${id}: bad status "${st}"`]);
      const badRoles = listField(e.fields.roles).filter((r) => !['all', 'manager', ...ROLES].includes(r));
      if (badRoles.length) problems.push(['error', where, `${id}: unknown role(s) ${badRoles.join(',')}`]);
      if ('covered by' in e.fields) {
        const ids = listField(e.fields['covered by']);
        if (!ids.length || ids.some((r) => !/^R-[A-Z]+-\d+$/.test(r))) problems.push(['error', where, `${id}: **Covered by:** must list rule ids (R-GIT-1, …)`]);
        for (const r of ids.filter((x) => /^R-[A-Z]+-\d+$/.test(x) && !ruleIds.has(x))) problems.push(['error', where, `${id}: covered by ${r}, which does not exist`]);
      }
    }
    if (kind === 'rules') {
      const roles = e.m[2].split(',').map((s) => s.trim());
      const bad = roles.filter((r) => !['all', 'manager', ...ROLES].includes(r));
      if (bad.length) problems.push(['error', where, `${id}: unknown role(s) ${bad.join(',')}`]);
    }
    if (e.fields.source && VAGUE.test(e.fields.source)) problems.push(['error', where, `${id}: vague source`]);
    const sec = findSecret(e.raw.join('\n'));
    if (sec) problems.push(['error', where, `${id}: looks like a secret (${mask(sec)})`]);
  }
  if (kind === 'decisions') {
    for (const e of entries) {
      const m = /^superseded-by (DEC-[GP]-\d{3})$/.exec(e.fields.status || '');
      if (m && !ids.has(m[1])) problems.push(['error', `${rel}:${e.line}`, `${e.m?.[1]}: superseded-by ${m[1]} does not exist`]);
    }
  }
  return entries.length;
}
function cmdLint({ opt }) {
  const problems = [];
  const counts = {};
  const lp = ledgerPaths(ROOT);
  const ruleIds = new Set(loadRules().map((e) => e.m?.[1]).filter(Boolean));
  counts.globalRules = lintLedger(lp.globalRules, 'rules', problems);
  counts.globalDecisions = lintLedger(lp.globalDecisions, 'decisions', problems, ruleIds);
  counts.projectRules = lintLedger(lp.projectRules, 'rules', problems);
  counts.projectDecisions = lintLedger(lp.projectDecisions, 'decisions', problems, ruleIds);
  if (!lp.globalRules) problems.push(['warn', 'knowledge', 'knowledge home not found (team.mjs setup --home …)']);
  // plugin files
  const agentsDir = path.join(PLUGIN_ROOT, 'agents');
  const seen = new Set();
  for (const f of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir).filter((x) => x.endsWith('.md')) : []) {
    const p = path.join(agentsDir, f);
    const fm = frontmatter(readText(p));
    if (!fm) { problems.push(['error', p, 'missing frontmatter']); continue; }
    for (const k of ['name', 'description', 'tools', 'model']) if (!fm[k]) problems.push(['error', p, `frontmatter: missing ${k}`]);
    const tools = (fm.tools || '').split(',').map((s) => s.trim());
    for (const banned of ['Agent', 'Task', 'AskUserQuestion']) if (tools.includes(banned)) problems.push(['error', p, `worker must not have ${banned}`]);
    if (READONLY_ROLES.includes(fm.name) && tools.some((t) => ['Edit', 'MultiEdit', 'NotebookEdit'].includes(t))) problems.push(['error', p, `${fm.name} is read-only: no Edit tools`]);
    if (fm.name && !ROLES.includes(fm.name)) problems.push(['warn', p, `agent ${fm.name} is not a known role (update ROLES in lib/common.mjs)`]);
    seen.add(fm.name);
  }
  for (const r of ROLES) if (!seen.has(r)) problems.push(['error', agentsDir, `missing agent for role ${r}`]);
  const hooksFile = path.join(PLUGIN_ROOT, 'hooks', 'hooks.json');
  const hooks = readJSON(hooksFile);
  if (!hooks?.hooks) problems.push(['error', hooksFile, 'missing or invalid JSON']);
  else {
    for (const [ev, arr] of Object.entries(hooks.hooks)) for (const h of arr.flatMap((x) => x.hooks || [])) {
      const m = /\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/.exec(h.command || '');
      if (m && !exists(path.join(PLUGIN_ROOT, m[1]))) problems.push(['error', hooksFile, `${ev}: ${m[1]} does not exist`]);
    }
  }
  const skill = path.join(PLUGIN_ROOT, 'skills', 'lead', 'SKILL.md');
  const sfm = frontmatter(readText(skill));
  if (!sfm?.name || !sfm?.description) problems.push(['error', skill, 'skill frontmatter needs name + description']);
  if (!exists(CONTRACT_PATH)) problems.push(['error', CONTRACT_PATH, 'missing']);
  // project config
  if (hasTeam(ROOT)) {
    const cfgFile = path.join(teamDir(ROOT), 'config.json');
    const raw = readJSON(cfgFile);
    if (!raw) problems.push(['error', cfgFile, 'invalid JSON']);
    else {
      if (raw.approval && !['plan', 'auto', 'phase'].includes(raw.approval)) problems.push(['error', cfgFile, `approval must be plan|auto|phase`]);
      for (const p of raw.protected_paths || []) if (typeof p !== 'string' && !p?.glob) problems.push(['error', cfgFile, 'protected_paths entries need a glob']);
      for (const r of raw.outward_commands || []) { try { new RegExp(r); } catch { problems.push(['error', cfgFile, `outward_commands: bad regex ${r}`]); } }
      const sp = stackProblem(raw.stack);
      if (sp) problems.push(['error', cfgFile, sp]);
      const wp = workersConfigProblem(raw.workers);
      if (wp) problems.push(['error', cfgFile, wp]);
      const gp = gitConfigProblem(raw.git) || graphConfigProblem(raw.graph) || reportConfigProblem(raw.report);
      if (gp) problems.push(['error', cfgFile, gp]);
    }
  }
  const errors = problems.filter((p) => p[0] === 'error');
  for (const [lvl, where, msg] of problems) out(`${lvl.toUpperCase()} ${where}: ${msg}`);
  out(`lint: ${errors.length} error(s), ${problems.length - errors.length} warning(s) · rules ${counts.globalRules}+${counts.projectRules} · decisions ${counts.globalDecisions}+${counts.projectDecisions}`);
  if (errors.length) process.exitCode = 1;
  if (opt.quiet && !errors.length) return;
}

// ---------------------------------------------------------------- help / main
const HELP = `team.mjs: state + ledgers for the /team:lead harness, any agent host (project: ${ROOT})

setup [--home <ai-agents-team repo>/knowledge]   remember where the shared RULES/DECISIONS live
knowledge                                is it loaded here? anything not shared with other machines? (+ commands)
install claude|gemini|codex|skill|agents-md  wire the team into an agent host (see README)
playbook [--host claude|gemini|codex|generic] [args]   the manager playbook (entry point on non-Claude hosts)
init [--force]                           create .team/ in this repo: detects the stack, fills the config from it, builds the code graph (JS/TS)
detect [--out proposal.json]             which stack this repo is (flutter, js, …) and the config it implies (changes nothing)
config [--from proposal.json] [--set key=<json>]   show / update .team/config.json
projects [list] | add [<path>] | remove <path> | scan <dir…> [--depth 1-8]
                                         projects using the team on this machine (~/.ai-agents-team/projects.json, read by
                                         the Daily Report); init/start add theirs, scan finds older ones (default depth 4)
report [--date dd/MM|dd/MM/yyyy]         Daily Report data of one local day (default today) across every registered project:
                                         runs + your own commits, one line each, and a draft whose titles the lead writes
start "<task>" [--title t] [--approval plan|auto|phase] [--host h] [--base <branch>] [--no-worktree]
                                         open a run (marks this session as manager) in its own git worktree + branch;
                                         one run per session, any number of sessions in parallel; --title = 2–8 word English
                                         title the Daily Report shows (change it: set title)
--run-id <id>                            (any command) the run to act on, when the shell cannot tell its session
resume [run-id] [--host h] · end [--status done|cancelled]
ship --message "<commit msg>" [--title t] [--body-file f] [--qa-skipped --quote "<user's words>"]
                                         commit the run's worktree, merge the latest base (stops on conflict or overlap
                                         until qa re-verifies), push the branch, open the PR (gh)
worktree [show] | list | prune [--dry-run]   the run's worktree · all of them · remove clean ones whose PR is merged
graph query "<words>" [--budget n] | explain "<Name>" | affected "<Name>" | path "<A>" "<B>" | status
                                         ask the code graph: the run's code, or the project's when no run is active (JS/TS, graphify)
brief [--if-active] [--hook]             compact state of the active run
brief-template <role>                    skeleton of a self-contained worker brief
plan <S1[,S2…]> | --all | --summary     a worker's part of PLAN.md (+ what it depends on) | every subtask | the manager's view
usage [run-id] [--short]                 tokens per agent of a run, from the Claude Code transcripts
phase <name> <status> [--note] [--next "<…>"] · set next "<…>" · set size S|M|L [--note] · set title "<…>"
agent <key> <agentId>                    manual record (Claude Code hooks record subagents themselves)
worker <role> --brief-file f [--key k] [--host h] [--bg] [--model m]   run a worker as a headless agent CLI
wait [key…] [--timeout 480] · workers · kill <key…>|--all               follow / stop workers (wait/kill: CLI only)
question add --id --agent --q --options --why     (prints ANSWERED if already answered)
answer <qid> --by user|manager --a "…" [--source "…"]
approve plan|push|outward|deps|tools|delete --quote "<user's words>" [--match "<cmd part>"]
approvals                                list approval tokens
decide --scope project|global --topic t --decision --why --how --source --by user|manager [--supersedes ID]
       [--roles manager,dev,…] [--covered-by R-GIT-1,…]   (who onboard shows it to; rules that already state it)
decisions [--grep re] [--scope global|project] [--status active] [--run] [--full]
lesson add --scope global|project --group G --roles all|dev,qa --rule --why --source
rules [--role r] [--full]
design-history [--last 3]                directions picked lately across projects, old → new (designer avoids them)
design-history add --project p --direction "<name>" --dials 4/3/5/4 --fonts "<display> / <body>" --accent "#RRGGBB"   (manager, after the user picks)
onboard --role <role>                    what a worker reads first (CONTRACT + rules + config + decisions)
lint                                     check ledgers, agents, hooks, project config`;

const CMDS = {
  setup: cmdSetup, knowledge: cmdKnowledge, init: cmdInit, detect: cmdDetect, config: cmdConfig, projects: cmdProjects, report: cmdReport, start: cmdStart, resume: cmdResume, end: cmdEnd, brief: cmdBrief,
  'brief-template': cmdBriefTemplate, plan: cmdPlan, usage: cmdUsage, phase: cmdPhase, set: cmdSet, agent: cmdAgent, question: cmdQuestion,
  answer: cmdAnswer, approve: cmdApprove, approvals: cmdApprovals, decide: cmdDecide, decisions: cmdDecisions,
  lesson: cmdLesson, rules: cmdRules, 'design-history': cmdDesignHistory, onboard: cmdOnboard, lint: cmdLint,
  ship: cmdShip, worktree: cmdWorktree, graph: cmdGraph, worker: cmdWorker, wait: cmdWait, workers: cmdWorkers, kill: cmdKill, playbook: cmdPlaybook, install: cmdInstall,
};
const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '--help') { out(HELP); process.exit(0); }
if (!CMDS[cmd]) { out(`unknown command: ${cmd}\n\n${HELP}`); process.exit(2); }
try {
  const args = parseArgs(rest);
  if (args.opt['run-id'] && args.opt['run-id'] !== true) HINT.run = String(args.opt['run-id']);
  CMDS[cmd](args);
} catch (e) {
  if (e instanceof UsageError) { process.stderr.write(`team.mjs ${cmd}: ${e.message}\n`); process.exit(2); }
  throw e;
}

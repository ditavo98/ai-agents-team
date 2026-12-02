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
} from './lib/common.mjs';
import {
  WORKER_HOSTS, ALL_HOSTS, detectHost, workerCommand, guardStatus, onPath, contextOutput,
  geminiExtension, codexPrompt, pointerSkill, agentsMdSnippet, writeFiles,
} from './lib/hosts.mjs';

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
const VAGUE = /^\s*(n\/?a|none|unknown|assum\w*|guess\w*|tbd|todo|-+|\?+|common sense|obvious|best practice|i think|probably)\s*$/i;

function requireTeam() { if (!hasTeam(ROOT)) fail(`No .team/ in ${ROOT}. Run: node "${TEAM_BIN}" init`); }
function requireRun() {
  requireTeam();
  const id = currentRunId(ROOT);
  if (!id) fail('No active run. Start one: team.mjs start "<task>"');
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
  saveHome({ knowledge: k, set_at: nowIso() });
  out(`knowledge home → ${k}\n(saved in ${teamHomeFile()})`);
}

function detectCommands(root) {
  const c = { ...DEFAULT_CONFIG.commands };
  const pkg = readJSON(path.join(root, 'package.json'));
  if (pkg) {
    const pm = exists(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' : exists(path.join(root, 'yarn.lock')) ? 'yarn'
      : exists(path.join(root, 'bun.lockb')) || exists(path.join(root, 'bun.lock')) ? 'bun' : 'npm';
    const run = (s) => (pm === 'npm' ? `npm run ${s}` : `${pm} ${s}`);
    c.install = pm === 'npm' ? 'npm ci' : pm === 'yarn' ? 'yarn install --frozen-lockfile' : `${pm} install --frozen-lockfile`;
    const sc = pkg.scripts || {};
    for (const [key, names] of Object.entries({ dev: ['dev', 'start'], build: ['build'], test: ['test', 'test:unit'], lint: ['lint'], typecheck: ['typecheck', 'type-check', 'tsc'] })) {
      const n = names.find((x) => sc[x]); if (n) c[key] = n === 'test' && pm === 'npm' ? 'npm test' : run(n);
    }
  } else if (exists(path.join(root, 'pubspec.yaml'))) {
    Object.assign(c, { install: 'flutter pub get', test: 'flutter test', lint: 'flutter analyze', build: 'flutter build apk --debug' });
  } else if (exists(path.join(root, 'Cargo.toml'))) {
    Object.assign(c, { build: 'cargo build', test: 'cargo test', lint: 'cargo clippy' });
  } else if (exists(path.join(root, 'pyproject.toml')) || exists(path.join(root, 'requirements.txt'))) {
    Object.assign(c, { test: 'pytest' });
  }
  return c;
}
function addGitExclude(root, lines) {
  const ex = path.join(root, '.git', 'info', 'exclude');
  if (!isDir(path.join(root, '.git'))) return false;
  const cur = readText(ex);
  const add = lines.filter((l) => !cur.split('\n').includes(l));
  if (add.length) { fs.mkdirSync(path.dirname(ex), { recursive: true }); fs.appendFileSync(ex, (cur.endsWith('\n') || !cur ? '' : '\n') + add.join('\n') + '\n'); }
  return true;
}
function cmdInit({ opt }) {
  const root = path.resolve(String(opt.root || ROOT));
  const td = teamDir(root);
  if (hasTeam(root) && !opt.force) {
    out(`.team/ already exists in ${root}. Nothing changed. (--force rewrites config.json only)`);
    return;
  }
  fs.mkdirSync(path.join(td, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(td, 'state'), { recursive: true });
  const cfg = { ...DEFAULT_CONFIG, commands: detectCommands(root) };
  writeJSON(path.join(td, 'config.json'), cfg);
  if (!exists(path.join(td, 'DECISIONS.md'))) {
    fs.writeFileSync(path.join(td, 'DECISIONS.md'), `# Project decisions (DEC-P)\n\nWritten only via \`team.mjs decide --scope project\`. Read before asking the user again.\nFormat and statuses: see knowledge/DECISIONS.md in the ai-agents-team repo.\n\n## Entries\n`);
  }
  if (!exists(path.join(td, 'RULES.md'))) {
    fs.writeFileSync(path.join(td, 'RULES.md'), `# Project rules (R-*)\n\nProject-only lessons. Written via \`team.mjs lesson add --scope project\`.\n\n## Entries\n`);
  }
  const excluded = addGitExclude(root, ['.team/runs/', '.team/state/']);
  out(`initialised ${td}`);
  out(`detected commands: ${JSON.stringify(cfg.commands)}`);
  out(excluded ? 'added .team/runs/ and .team/state/ to .git/info/exclude (local only; .gitignore untouched)' : 'not a git repo: nothing excluded');
  out('CONFIRM WITH THE USER before work starts: commands, protected_paths (generated/synced code), approval mode (plan|auto|phase).');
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
  const wp = workersConfigProblem(cfg.workers);
  if (wp) fail(wp);
  if (changed.length) { writeJSON(f, cfg); out(`config updated: ${changed.join(', ')}`); }
  out(JSON.stringify(loadConfig(ROOT), null, 2));
}

// ---------------------------------------------------------------- runs
function cmdStart({ pos, opt }) {
  requireTeam();
  const task = pos.join(' ').trim();
  if (!task) fail('Usage: team.mjs start "<task in the user\'s words>" [--host claude|gemini|codex|generic]');
  const host = opt.host && opt.host !== true ? String(opt.host) : detectHost();
  if (host && !ALL_HOSTS.includes(host)) fail(`--host ${ALL_HOSTS.join('|')}`);
  const cur = currentRunId(ROOT);
  if (cur && !loadStatus(ROOT, cur)?.ended) fail(`Run ${cur} is still active. Ask the user: continue (team.mjs resume) or close it (team.mjs end --status cancelled).`);
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const id = `${stamp}-${slugify(task)}`;
  const dir = runDir(ROOT, id);
  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  const cfg = loadConfig(ROOT);
  fs.writeFileSync(path.join(dir, 'TASK.md'), `# Task\n\n${task}\n\n_Started ${nowIso()} · approval mode: ${opt.approval || cfg.approval}_\n`);
  saveStatus(ROOT, id, {
    id, task, created: nowIso(), host: host || null, approval: opt.approval || cfg.approval, plan_approved: false,
    phases: {}, agents: {}, next: 'clarify', decisions: [], ended: null,
  });
  fs.writeFileSync(path.join(teamDir(ROOT), 'runs', 'CURRENT'), id + '\n');
  cmdBrief({ opt: {} });
}
function cmdResume({ pos, opt }) {
  requireTeam();
  const id = pos[0] || currentRunId(ROOT);
  if (!id || !loadStatus(ROOT, id)) fail('No run to resume. Runs: ' + listRuns().join(', '));
  const st = loadStatus(ROOT, id);
  if (opt.host && opt.host !== true) { if (!ALL_HOSTS.includes(String(opt.host))) fail(`--host ${ALL_HOSTS.join('|')}`); st.host = String(opt.host); }
  st.ended = null;
  saveStatus(ROOT, id, st);
  fs.writeFileSync(path.join(teamDir(ROOT), 'runs', 'CURRENT'), id + '\n');
  cmdBrief({ opt: {} });
}
function listRuns() {
  try { return fs.readdirSync(path.join(teamDir(ROOT), 'runs')).filter((n) => isDir(runDir(ROOT, n))).sort(); } catch { return []; }
}
function cmdEnd({ opt }) {
  const { id, st } = requireRun();
  st.ended = nowIso(); st.result = opt.status || 'done';
  saveStatus(ROOT, id, st);
  try { fs.unlinkSync(path.join(teamDir(ROOT), 'runs', 'CURRENT')); } catch { /* ignore */ }
  out(`run ${id} closed (${st.result}). Manager mode off for this session.`);
}
function cmdPhase({ pos, opt }) {
  const { id, st } = requireRun();
  const [name, status] = pos;
  if (!name || !['running', 'ok', 'warn', 'fail', 'blocked', 'skipped'].includes(status)) fail('Usage: team.mjs phase <name> running|ok|warn|fail|blocked|skipped [--note "…"]');
  st.phases[name] = { status, note: opt.note || '', at: nowIso() };
  saveStatus(ROOT, id, st);
  out(`phase ${name} = ${status}`);
}
function cmdSet({ pos }) {
  const { id, st } = requireRun();
  const [key, ...rest] = pos;
  if (key !== 'next' || !rest.length) fail('Usage: team.mjs set next "<next step>"');
  st.next = rest.join(' ');
  saveStatus(ROOT, id, st);
  out(`next = ${st.next}`);
}
function cmdAgent({ pos }) {
  const { id, st } = requireRun();
  const [key, agentId] = pos;
  if (!key || !agentId) fail('Usage: team.mjs agent <key e.g. dev:1> <agentId>');
  st.agents[key] = agentId;
  saveStatus(ROOT, id, st);
  out(`agent ${key} = ${agentId}`);
}

// ---------------------------------------------------------------- brief
function openQuestions(dir) {
  const qs = readText(path.join(dir, 'questions.jsonl')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const ans = readJSON(path.join(dir, 'answers.json'), {});
  return { qs, ans, open: qs.filter((q) => !ans[q.id]) };
}
function cmdBrief({ opt }) {
  if (!hasTeam(ROOT)) { if (!opt['if-active']) out(`No .team/ in ${ROOT}.`); return; }
  const id = currentRunId(ROOT);
  const st = id ? loadStatus(ROOT, id) : null;
  if (!st || st.ended) { if (!opt['if-active']) out('No active run.'); return; }
  const dir = runDir(ROOT, id);
  const { open } = openQuestions(dir);
  const phases = Object.entries(st.phases).map(([k, v]) => `${k}=${v.status}${v.note ? ` (${v.note.slice(0, 60)})` : ''}`).join(' · ') || '(none yet)';
  const cfg = loadConfig(ROOT);
  const mapped = Object.entries(cfg.workers || {}).filter(([, v]) => v).map(([k, v]) => `${k}→${v}`).join(' ');
  const cli = workerMetas(dir).map((m) => `${m.key}=${m.status}${m.result ? `(${m.result})` : ''}`).join(' ');
  const native = !st.host || st.host === 'claude' ? 'Claude subagents team:*' : `team.mjs worker via ${st.host}`;
  const lines = [
    `[team] active run ${id}`,
    `TEAM_BIN: ${TEAM_BIN}`,
    `HOST: ${st.host || '-'} · PLAYBOOK: node "${TEAM_BIN}" playbook --host ${st.host || 'claude'}`,
    `WORKERS: ${mapped ? `${mapped} (others: ${native})` : native}${cli ? ` · CLI runs: ${cli}` : ''}`,
    `TASK: ${st.task.split('\n')[0].slice(0, 200)}`,
    `RUN: ${dir}`,
    `APPROVAL: ${st.approval} · plan approved: ${st.plan_approved ? `yes ("${(st.plan_approved_quote || '').slice(0, 60)}")` : 'no'}`,
    `PHASES: ${phases}`,
    `NEXT: ${st.next || '-'}`,
    `AGENTS: ${Object.entries(st.agents).map(([k, v]) => `${k}=${v}`).join(' ') || '-'}`,
    `OPEN QUESTIONS: ${open.map((q) => `${q.id}(${q.agent}): ${q.q.slice(0, 80)}`).join(' | ') || '-'}`,
    `DECISIONS THIS RUN: ${st.decisions.join(', ') || '-'}`,
  ];
  if (opt.hook) lines.push('If this session is the team manager, keep following the /team:lead playbook. Do not re-read files to rebuild state; this brief is the state.');
  out(opt.hook && opt.host === 'gemini' ? contextOutput('gemini', 'SessionStart', lines.join('\n')) : lines.join('\n'));
}
function cmdBriefTemplate({ pos }) {
  const role = pos[0];
  if (!ROLES.includes(role)) fail(`Usage: team.mjs brief-template <${ROLES.join('|')}>`);
  const id = currentRunId(ROOT);
  const dir = id ? runDir(ROOT, id) : '<run dir>';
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
    `INPUTS: <paths/ids only: ${dir}/PLAN.md#S2, src/foo.ts:40-90, Q3 answer, DEC-P-004>`,
    `CONTEXT: <facts the worker cannot find itself, ≤5 lines; never paste file contents>`,
    `DECISIONS: <DEC ids that apply, or none>`,
    `LIMITS: ${limits}; at most <N> attempts`,
    `ACCEPT: <checkable acceptance criteria>`,
    `CONFIRMED_BY_USER: <none | action id the user approved>`,
    `Start with: node "${TEAM_BIN}" onboard --role ${role}  — then reply with the §R block.`,
  ].join('\n'));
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
  const tok = { id: `A${list.length + 1}`, kind, match: opt.match && opt.match !== true ? String(opt.match) : '', quote, run: currentRunId(ROOT), created: nowIso(), used_at: null };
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
    `**Status:** ${status}`,
    '',
  ].join('\n');
  fs.writeFileSync(file, body.replace(/\n*$/, '\n\n') + entry);
  const id0 = currentRunId(ROOT);
  if (id0 && hasTeam(ROOT)) { const st = loadStatus(ROOT, id0); if (st) { st.decisions.push(id); saveStatus(ROOT, id0, st); } }
  out(`${id} recorded (${status}) → ${file}`);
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
}

// ---------------------------------------------------------------- onboard (worker's first call)
function cmdOnboard({ opt }) {
  const role = String(opt.role || '');
  if (!ROLES.includes(role)) fail(`Usage: team.mjs onboard --role <${ROLES.join('|')}>`);
  out(readText(CONTRACT_PATH).trim());
  out(`\n## Rules that apply to you (${role}) — cite by id`);
  for (const e of rulesFor(role)) out(`- ${e.m?.[1]}: ${e.fields.rule || ''}`);
  if (hasTeam(ROOT)) {
    const cfg = loadConfig(ROOT);
    out('\n## Project config (.team/config.json)');
    out(`root: ${ROOT}`);
    out(`commands: ${Object.entries(cfg.commands).filter(([, v]) => v).map(([k, v]) => `${k}=\`${v}\``).join(' · ') || '(none set: ask)'}`);
    out(`protected (never hand-edit): ${(cfg.protected_paths || []).map((p) => (typeof p === 'string' ? p : `${p.glob}${p.fix_via ? ` → fix via ${p.fix_via}` : ''}`)).join(' · ') || '(none)'}`);
    if (role === 'qa') out(`your write lane: ${(cfg.lanes.qa || []).join(', ')} + .team/runs/**`);
    if (role === 'designer') out(`your write lane: .team/runs/**/design/** ${(cfg.lanes.designer || []).join(', ')}`);
    if (cfg.notes) out(`notes: ${cfg.notes}`);
  }
  out('\n## Decisions already made (do not re-ask; cite the id)');
  const decs = loadDecisions(['global', 'project']).filter((e) => !(e.fields.status || '').startsWith('superseded'));
  for (const e of decs) out(`- ${e.m?.[1]} [${e.fields.status}] ${e.m?.[3]}: ${(e.fields.decision || '').slice(0, 140)}`);
  out(`\nDetails: node "${TEAM_BIN}" decisions --grep <word> --full · node "${TEAM_BIN}" rules --role ${role} --full`);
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
const workersDir = (dir) => path.join(dir, 'workers');
const keySlug = (k) => String(k).replace(/[^\w.-]+/g, '-');
function workerMetas(dir) {
  const wd = workersDir(dir);
  let names = [];
  try { names = fs.readdirSync(wd).filter((n) => n.endsWith('.json')).sort(); } catch { return []; }
  return names.map((n) => ({ file: path.join(wd, n), ...readJSON(path.join(wd, n), {}) })).filter((m) => m.key);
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
  return { body: stripFrontmatter(text).trim(), tools: (fm.tools || '').split(',').map((x) => x.trim()).filter(Boolean) };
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
/** The §R block: from the last "STATUS: …" line to the end. */
function extractReply(text) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*STATUS:\s*(ok|warn|fail|blocked)\b/.test(lines[i])) return lines.slice(i).join('\n').replace(/\n?```\s*$/, '').trim();
  }
  return null;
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
    const args = [TEAM_BIN, 'worker', role, '--host', host, '--key', key, '--brief-file', briefFile, '--child'];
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
  const [bin, args] = workerCommand(host, {
    prompt: workerPrompt(role, host, brief), role, readOnly: READONLY_ROLES.includes(role), tools: roleSpec(role).tools,
    lastFile, model: opt.model && opt.model !== true ? opt.model : '',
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
  writeJSON(metaFile, { ...meta, pid: process.pid, status: 'done', result, exit: r.status, ended: nowIso() });
  out(`worker ${key} (${role} via ${host}) finished: ${result} (exit ${r.status})`);
  out(replyText);
  out(`log: ${log}`);
}

function cmdWait({ pos, opt }) {
  const { dir } = requireRun();
  const limit = Math.max(1, Number(opt.timeout) || 480) * 1000;
  const startRunning = workerMetas(dir).filter((m) => refreshMeta(m).status === 'running').map((m) => m.key);
  const keys = pos.length ? pos : startRunning;
  for (const k of keys) if (!workerMetas(dir).some((m) => m.key === k)) fail(`unknown worker ${k}. List: node "${TEAM_BIN}" workers`);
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
  if (!metas.length) { out('no CLI workers in this run'); return; }
  for (const m of metas) out(`${m.key} · ${m.role} via ${m.host} (guard ${m.guard}) · ${m.status}${m.result ? ` ${m.result}` : ''} · ${m.started}${m.ended ? ` → ${m.ended}` : ''}`);
}
function cmdKill({ pos, opt }) {
  const { dir } = requireRun();
  if (!pos.length && !opt.all) fail('Usage: team.mjs kill <key…> | --all');
  const metas = workerMetas(dir).map(refreshMeta).filter((m) => m.status === 'running' && (opt.all || pos.includes(m.key)));
  if (!metas.length) { out('nothing running to stop'); return; }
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
    out(`Start runs with: node "${TEAM_BIN}" start "<task>" --host ${host}`);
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
function lintLedger(file, kind, problems) {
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
  counts.globalRules = lintLedger(lp.globalRules, 'rules', problems);
  counts.globalDecisions = lintLedger(lp.globalDecisions, 'decisions', problems);
  counts.projectRules = lintLedger(lp.projectRules, 'rules', problems);
  counts.projectDecisions = lintLedger(lp.projectDecisions, 'decisions', problems);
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
      const wp = workersConfigProblem(raw.workers);
      if (wp) problems.push(['error', cfgFile, wp]);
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
install claude|gemini|codex|skill|agents-md  wire the team into an agent host (see README)
playbook [--host claude|gemini|codex|generic] [args]   the manager playbook (entry point on non-Claude hosts)
init [--force]                           create .team/ in this repo (config, ledgers, runs/)
config [--from proposal.json] [--set key=<json>]   show / update .team/config.json
start "<task>" [--approval plan|auto|phase] [--host h]   open a run (marks this session as manager)
resume [run-id] [--host h] · end [--status done|cancelled]
brief [--if-active] [--hook]             compact state of the active run
brief-template <role>                    skeleton of a self-contained worker brief
phase <name> <status> [--note] · set next "<…>" · agent <key> <agentId>
worker <role> --brief-file f [--key k] [--host h] [--bg] [--model m]   run a worker as a headless agent CLI
wait [key…] [--timeout 480] · workers · kill <key…>|--all               follow / stop CLI workers
question add --id --agent --q --options --why     (prints ANSWERED if already answered)
answer <qid> --by user|manager --a "…" [--source "…"]
approve plan|push|outward|deps|tools|delete --quote "<user's words>" [--match "<cmd part>"]
approvals                                list approval tokens
decide --scope project|global --topic t --decision --why --how --source --by user|manager [--supersedes ID]
decisions [--grep re] [--scope global|project] [--status active] [--run] [--full]
lesson add --scope global|project --group G --roles all|dev,qa --rule --why --source
rules [--role r] [--full]
onboard --role <role>                    what a worker reads first (CONTRACT + rules + config + decisions)
lint                                     check ledgers, agents, hooks, project config`;

const CMDS = {
  setup: cmdSetup, init: cmdInit, config: cmdConfig, start: cmdStart, resume: cmdResume, end: cmdEnd, brief: cmdBrief,
  'brief-template': cmdBriefTemplate, phase: cmdPhase, set: cmdSet, agent: cmdAgent, question: cmdQuestion,
  answer: cmdAnswer, approve: cmdApprove, approvals: cmdApprovals, decide: cmdDecide, decisions: cmdDecisions,
  lesson: cmdLesson, rules: cmdRules, onboard: cmdOnboard, lint: cmdLint,
  worker: cmdWorker, wait: cmdWait, workers: cmdWorkers, kill: cmdKill, playbook: cmdPlaybook, install: cmdInstall,
};
const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '--help') { out(HELP); process.exit(0); }
if (!CMDS[cmd]) { out(`unknown command: ${cmd}\n\n${HELP}`); process.exit(2); }
try {
  CMDS[cmd](parseArgs(rest));
} catch (e) {
  if (e instanceof UsageError) { process.stderr.write(`team.mjs ${cmd}: ${e.message}\n`); process.exit(2); }
  throw e;
}

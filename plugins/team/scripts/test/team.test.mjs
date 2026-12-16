// node --test plugins/team/scripts/test/team.test.mjs
// team.mjs: ledgers refuse bad entries, lint catches broken ones, questions are never asked twice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../lib/common.mjs';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAM = path.join(SCRIPTS, 'team.mjs');
const REAL_KNOWLEDGE = path.resolve(SCRIPTS, '..', '..', '..', 'knowledge');
let HOME; let ROOT; let K; let ENV;

before(() => {
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'team-home-'));
  ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-proj-')));
  K = path.join(HOME, 'knowledge');
  fs.cpSync(REAL_KNOWLEDGE, K, { recursive: true });
  ENV = { ...process.env, TEAM_TEST_HOME: HOME, TEAM_KNOWLEDGE: K, TEAM_PROJECT: ROOT, TEAM_SESSION: 'sess-team-test', TEAM_GRAPHIFY_BIN: '/nonexistent/graphify' }; // one manager session
  delete ENV.CLAUDE_CODE_SESSION_ID;
  execFileSync('git', ['init', '-q'], { cwd: ROOT });
  fs.writeFileSync(path.join(ROOT, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', build: 'vite build', lint: 'eslint .' } }));
});
after(() => { fs.rmSync(HOME, { recursive: true, force: true }); fs.rmSync(ROOT, { recursive: true, force: true }); });

const run = (...args) => spawnSync('node', [TEAM, ...args], { cwd: ROOT, env: ENV, encoding: 'utf8' });
const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };
const bad = (re, ...args) => { const r = run(...args); assert.notEqual(r.status, 0, `expected failure: ${args.join(' ')}`); assert.match(r.stderr, re); };

test('init detects commands and excludes runs from git', () => {
  const o = ok('init');
  assert.match(o, /npm test/);
  assert.match(fs.readFileSync(path.join(ROOT, '.git', 'info', 'exclude'), 'utf8'), /\.team\/runs\//);
  assert.equal(fs.existsSync(path.join(ROOT, '.gitignore')), false);
});

test('start refuses a second active run', () => {
  ok('start', 'thêm nút đăng xuất');
  bad(/still active/, 'start', 'another task');
  assert.match(ok('brief'), /thêm nút đăng xuất/);
});

test('decide: user decisions must quote the user; manager decisions need an anchored source', () => {
  bad(/quote the user/, 'decide', '--topic', 'ux', '--decision', 'd', '--why', 'w', '--how', 'h', '--source', 'chat today', '--by', 'user');
  bad(/anchored/, 'decide', '--topic', 'ux', '--decision', 'd', '--why', 'w', '--how', 'h', '--source', 'best practice', '--by', 'manager');
  const o = ok('decide', '--topic', 'ux', '--decision', 'Logout button in the header', '--why', 'user said so', '--how', 'header right', '--source', '"để trên header" (2026-12-02)', '--by', 'user');
  assert.match(o, /DEC-P-001 recorded \(active\)/);
  const m = ok('decide', '--topic', 'ux', '--decision', 'Confirm dialog before logout', '--why', 'standard UX', '--how', 'reuse ConfirmDialog', '--source', 'src/components/ConfirmDialog.tsx:12', '--by', 'manager');
  assert.match(m, /DEC-P-002 recorded \(unconfirmed-default\)/);
  assert.match(ok('decisions', '--run'), /DEC-P-001.*DEC-P-002|DEC-P-002/s);
});

test('decide refuses secrets', () => {
  bad(/secret/, 'decide', '--topic', 'env', '--decision', 'use key sk-ant-abcdefghijklmnopqrstuvwxyz', '--why', 'w', '--how', 'h', '--source', '"ok" (chat)', '--by', 'user');
});

test('supersede marks the old decision', () => {
  ok('decide', '--topic', 'ux', '--decision', 'Logout in the profile menu', '--why', 'user changed mind', '--how', 'menu', '--source', '"để trong menu" (2026-12-02)', '--by', 'user', '--supersedes', 'DEC-P-001');
  const text = fs.readFileSync(path.join(ROOT, '.team', 'DECISIONS.md'), 'utf8');
  assert.match(text, /### DEC-P-001[\s\S]*?\*\*Status:\*\* superseded-by DEC-P-003/);
  assert.doesNotMatch(ok('decisions'), /DEC-P-001/);
  assert.match(ok('lint'), /0 error/);
});

test('questions are never asked twice', () => {
  assert.match(ok('question', 'add', '--id', 'dev-1', '--agent', 'dev', '--q', 'Which icon?', '--options', 'A|B'), /OPEN dev-1/);
  bad(/anchored/, 'answer', 'dev-1', '--by', 'manager', '--a', 'A', '--source', 'n/a');
  ok('answer', 'dev-1', '--by', 'user', '--a', 'A');
  assert.match(ok('question', 'add', '--id', 'dev-1', '--agent', 'dev', '--q', 'Which icon?'), /ANSWERED dev-1: A/);
  assert.match(ok('question', 'add', '--id', 'qa-7', '--agent', 'qa', '--q', 'which  ICON?'), /ANSWERED dev-1/);
});

test('approve needs the user quote', () => {
  bad(/quote/, 'approve', 'plan');
  ok('approve', 'plan', '--quote', 'chạy đi');
  assert.match(ok('brief'), /plan approved: yes/);
});

test('lesson add appends a rule with the next id, refuses duplicates', () => {
  const o = ok('lesson', 'add', '--group', 'SCOPE', '--roles', 'dev', '--rule', 'Never rename public APIs in a bug fix.', '--why', 'renamed export broke callers', '--source', '"đừng đổi tên hàm" (2026-12-02)');
  assert.match(o, /R-SCOPE-9 added/);
  bad(/already exists/, 'lesson', 'add', '--group', 'SCOPE', '--roles', 'dev', '--rule', 'Never rename public APIs in a bug fix.', '--why', 'x', '--source', '"x y z" (chat)');
  bad(/roles/, 'lesson', 'add', '--group', 'X', '--roles', 'boss', '--rule', 'r', '--why', 'w', '--source', '"aa bb"');
});

test('lint catches a broken ledger entry', () => {
  const f = path.join(K, 'DECISIONS.md');
  const orig = fs.readFileSync(f, 'utf8');
  fs.appendFileSync(f, '\n### DEC-G-001 · 2026-12-02 · git · scope: global\n**Decision:** dup\n**Why:** x\n**How to apply:** y\n**Status:** active\ntoken = ghp_abcdefghijklmnopqrstuvwxyz0123456789\n');
  const r = run('lint');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /duplicate id DEC-G-001/);
  assert.match(r.stdout, /missing \*\*Source/);
  assert.match(r.stdout, /looks like a secret/);
  fs.writeFileSync(f, orig);
  assert.match(ok('lint'), /0 error/);
});

test('onboard prints contract, role rules, config and only the decisions that role needs', () => {
  const o = ok('onboard', '--role', 'qa');
  assert.match(o, /# CONTRACT/);
  assert.match(o, /^- R-VERIFY-3:/m);
  assert.doesNotMatch(o, /R-DESIGN-1/);
  assert.match(o, /commands: .*test=`npm test`/);
  // a rule the CONTRACT cites by id is stated there, not listed again
  assert.match(o, /R-TEAM-3/);
  assert.doesNotMatch(o, /^- R-TEAM-3:/m);
  // decisions restating a rule in force (DEC-G-001 ~ R-GIT-1) or meant for other roles (DEC-G-026) are skipped
  assert.doesNotMatch(o, /DEC-G-001/);
  assert.doesNotMatch(o, /DEC-G-026/);
  assert.match(o, /^- DEC-G-033 /m);
  assert.match(o, /^- DEC-P-003 /m); // project decisions without Roles reach every role
  assert.match(o, /more decisions are for other roles/);
  // covered by a rule this role does not have (R-SCOPE-3 is dev's) → still shown
  assert.match(ok('onboard', '--role', 'reviewer'), /^- DEC-G-005 /m);
  assert.doesNotMatch(ok('onboard', '--role', 'dev'), /DEC-G-005/);
});

test('onboard: only the designer gets the design kit line, listing the .md files of the real kit folder', () => {
  const o = ok('onboard', '--role', 'designer');
  const m = /^design kit: (.+?) \(([^)]*)\)\. Read them; if your host cannot read outside the project, use cat\. History: node ".*team\.mjs" design-history$/m.exec(o);
  assert.ok(m, o);
  assert.ok(fs.statSync(m[1]).isDirectory(), m[1]);
  assert.deepEqual(m[2].split(', '), fs.readdirSync(m[1]).filter((f) => f.endsWith('.md')).sort());
  assert.doesNotMatch(ok('onboard', '--role', 'dev'), /^design kit:/m);
});

test('bundled skills: each skills/<dir> is well-formed and licensed, the designer preloads only skills that exist, design-direction keeps no history file', () => {
  const PLUGIN = path.resolve(SCRIPTS, '..');
  const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');
  const dirs = fs.readdirSync(path.join(PLUGIN, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const need of ['lead', 'design-direction', 'unslop', 'frontend-design']) assert.ok(dirs.includes(need), `skills/${need}/ is missing`);
  // the folder name is the skill's command name (/team:<dir>), so it must equal the frontmatter name
  for (const d of dirs) {
    const fm = frontmatter(read('skills', d, 'SKILL.md'));
    assert.ok(fm, `skills/${d}/SKILL.md has no frontmatter`);
    assert.equal(fm.name, d, `skills/${d}/SKILL.md: name must equal the folder name`);
    assert.ok(fm.description, `skills/${d}/SKILL.md has no description`);
  }
  // redistributed third-party skills ship their licence text
  const apache = read('skills', 'frontend-design', 'LICENSE.txt');
  assert.match(apache, /Apache License/);
  assert.match(apache, /Version 2\.0/);
  assert.match(read('skills', 'unslop', 'LICENSE'), /Attribution 4\.0 International/);
  // every `team:<x>` the designer preloads is a bundled skill, and the designer can preload it (not disable-model-invocation)
  const preload = frontmatter(read('agents', 'designer.md')).skills;
  assert.ok(preload, 'designer.md preloads no skills');
  for (const entry of preload.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter((s) => s.startsWith('team:'))) {
    const x = entry.slice('team:'.length);
    const skillFile = path.join(PLUGIN, 'skills', x, 'SKILL.md');
    assert.ok(fs.existsSync(skillFile), `designer.md preloads ${entry}, but skills/${x}/SKILL.md does not exist`);
    assert.notEqual(frontmatter(fs.readFileSync(skillFile, 'utf8'))['disable-model-invocation'], 'true', `${entry} is preloaded by the designer, so it must stay model-invocable`);
  }
  // design-direction writes history through team.mjs (the plugin folder is replaced on every update), never next to itself
  const dd = read('skills', 'design-direction', 'SKILL.md');
  assert.match(dd, /design-history/);
  assert.doesNotMatch(dd, /this skill's folder/);
  // every ${CLAUDE_PLUGIN_ROOT}/<path> a bundled skill runs must exist in the plugin (same check lint does for hooks)
  let ddPaths = 0;
  for (const d of dirs) {
    for (const m of read('skills', d, 'SKILL.md').matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"'\s`]+)/g)) {
      assert.ok(fs.existsSync(path.join(PLUGIN, m[1])), `skills/${d}/SKILL.md runs \${CLAUDE_PLUGIN_ROOT}/${m[1]}, which does not exist in the plugin`);
      if (d === 'design-direction') ddPaths += 1;
    }
  }
  assert.ok(ddPaths >= 2, `design-direction/SKILL.md should reference the plugin's team.mjs in its read and record steps, found ${ddPaths} path(s)`);
  const all = fs.readdirSync(path.join(PLUGIN, 'skills', 'design-direction'), { recursive: true });
  assert.deepEqual(all.filter((f) => path.basename(f) === 'history.md'), []);
});

test('decide --roles / --covered-by steer onboard; lint checks them', () => {
  const args = ['decide', '--topic', 'ui', '--decision', 'Icons come from lucide only', '--why', 'one icon set', '--how', 'import from lucide-react', '--source', '"chỉ dùng lucide" (2026-12-02)', '--by', 'user'];
  bad(/--roles from/, ...args, '--roles', 'boss');
  bad(/unknown rule/, ...args, '--covered-by', 'R-NOPE-1');
  ok(...args, '--roles', 'designer,dev');
  assert.match(ok('onboard', '--role', 'dev'), /Icons come from lucide only/);
  assert.doesNotMatch(ok('onboard', '--role', 'qa'), /Icons come from lucide only/);
  const f = path.join(ROOT, '.team', 'DECISIONS.md');
  const orig = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, orig.replace(/\*\*Roles:\*\* designer, dev\n/, '**Roles:** designer, boss\n**Covered by:** R-NOPE-9\n'));
  const r = run('lint');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /unknown role\(s\) boss/);
  assert.match(r.stdout, /covered by R-NOPE-9, which does not exist/);
  fs.writeFileSync(f, orig);
});

test('set size / phase --next show up in brief', () => {
  bad(/set size S\|M\|L/, 'set', 'size', 'XL');
  assert.match(ok('set', 'size', 's', '--note', 'one file in the header'), /size = S \(one file in the header\)/);
  assert.match(ok('phase', 'plan', 'ok', '--note', 'S1', '--next', 'show the plan'), /next = show the plan/);
  const b = ok('brief');
  assert.match(b, /SIZE: S \(one file in the header\)/);
  assert.match(b, /NEXT: show the plan/);
});

test('design-history: empty, add, last N old → new; bad or duplicate rows refused', () => {
  const file = path.join(K, 'DESIGN-HISTORY.md');
  fs.rmSync(file, { force: true }); // K is a copy of the live knowledge/: start without its real rows; add recreates the header
  assert.equal(ok('design-history').trim(), '(no design history yet)');
  const add = (project, direction, ...more) => ['design-history', 'add', '--project', project, '--direction', direction,
    '--dials', '4/3/5/4', '--fonts', 'Fraunces / Nunito Sans', '--accent', '#D9683A', ...more];
  assert.match(ok(...add('demo', 'Soft organic')), /^design history \+1 → .*DESIGN-HISTORY\.md\nOnly on this machine until/);
  const day = new Date().toISOString().slice(0, 10);
  assert.ok(fs.readFileSync(file, 'utf8').endsWith(`|---|---|---|---|---|---|\n| ${day} | demo | Soft organic | 4/3/5/4 | Fraunces / Nunito Sans | #D9683A |\n`));
  for (const d of ['Brutalist', 'Quiet luxury', 'Calm utility']) ok(...add('demo', d));
  const last = ok('design-history', '--last', '3');
  assert.match(last, /last 3 of 4, old → new/);
  assert.match(last, /^\| Date \| Project \| Direction/m);
  assert.doesNotMatch(last, /Soft organic/);
  assert.match(last, /\| Brutalist \|[\s\S]*\| Quiet luxury \|[\s\S]*\| Calm utility \|/);
  assert.equal(ok('design-history'), last); // default --last 3
  const before = fs.readFileSync(file, 'utf8');
  bad(/already in/, ...add('demo', 'Soft organic'));
  bad(/--dials/, ...add('demo', 'Neon', '--dials', '4/3/5'));
  bad(/--dials/, ...add('demo', 'Neon', '--dials', '0/3/5/4'));
  bad(/--accent/, ...add('demo', 'Neon', '--accent', 'red'));
  bad(/"\|"/, ...add('a|b', 'Neon'));
  bad(/--fonts is required/, 'design-history', 'add', '--project', 'demo', '--direction', 'Neon', '--dials', '4/3/5/4', '--accent', '#D9683A');
  bad(/secret/, ...add('demo', 'Neon', '--fonts', 'sk-ant-abcdefghijklmnopqrstuvwxyz / Inter'));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('knowledge: a missing home is loud everywhere', () => {
  const miss = { ...ENV, TEAM_KNOWLEDGE: path.join(HOME, 'not-mounted') };
  const with_ = (...args) => spawnSync('node', [TEAM, ...args], { cwd: ROOT, env: miss, encoding: 'utf8' });
  const o = with_('onboard', '--role', 'dev').stdout;
  assert.match(o, /WARNING: shared knowledge missing/);
  assert.match(o, /STATUS: warn/);
  assert.match(o, /global decisions not loaded/);
  assert.match(with_('brief').stdout, /KNOWLEDGE: MISSING .*not-mounted.*setup --home/);
  assert.match(with_('decisions').stdout, /WARNING: global decisions not loaded/);
  const k = with_('knowledge');
  assert.equal(k.status, 1);
  assert.match(k.stdout, /knowledge: MISSING/);
  const h = with_('design-history');
  assert.equal(h.status, 0);
  assert.match(h.stdout, /WARNING: shared knowledge missing/);
  assert.notEqual(with_('design-history', 'add', '--project', 'p', '--direction', 'd', '--dials', '4/3/5/4', '--fonts', 'a / b', '--accent', '#000000').status, 0);
});

test('knowledge: lessons not committed or pushed are listed, with the commands to share them', () => {
  assert.match(ok('knowledge'), /not a git repo/);
  const git = (...a) => execFileSync('git', ['-C', K, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  git('init', '-q'); git('add', 'RULES.md', 'DECISIONS.md', 'DESIGN-HISTORY.md'); git('commit', '-qm', 'base');
  assert.match(ok('knowledge'), /no upstream branch/);
  assert.match(ok('brief'), /KNOWLEDGE: out of sync .*no upstream branch/);
  const remote = path.join(HOME, 'shared.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git('remote', 'add', 'origin', remote); git('push', '-q', '-u', 'origin', 'HEAD');
  assert.match(ok('knowledge'), /in sync/);
  assert.doesNotMatch(ok('brief'), /KNOWLEDGE:/);
  const l = ok('lesson', 'add', '--group', 'TOOL', '--roles', 'dev', '--rule', 'Prefer rg over grep -r in big repos.', '--why', 'grep -r took minutes', '--source', '"dùng rg đi" (2026-12-02)');
  assert.match(l, /Only on this machine until/);
  const id = /(R-TOOL-\d+) added/.exec(l)[1];
  const k = ok('knowledge');
  assert.match(k, new RegExp(`uncommitted ${id}`));
  assert.match(k, /git -C ".*" add RULES\.md\n/);
  assert.match(k, new RegExp(`commit -m "knowledge: add ${id}"`));
  assert.match(k, /approve push --match/);
  assert.match(ok('brief'), new RegExp(`KNOWLEDGE: out of sync .*not committed: ${id}`));
  git('add', 'RULES.md'); git('commit', '-qm', 'lesson');
  assert.match(ok('knowledge'), /1 commit\(s\) not pushed/);
  git('push', '-q');
  assert.match(ok('knowledge'), /in sync/);
  // a design-history row is listed like a lesson, as "DESIGN-HISTORY +N"
  ok('design-history', 'add', '--project', 'shop', '--direction', 'Editorial', '--dials', '6/4/3/7', '--fonts', 'Fraunces / Nunito Sans', '--accent', '#1F6FEB');
  const h = ok('knowledge');
  assert.match(h, /uncommitted DESIGN-HISTORY \+1\b/);
  assert.match(h, /git -C ".*" add DESIGN-HISTORY\.md\n/);
  assert.match(ok('brief'), /KNOWLEDGE: out of sync .*not committed: DESIGN-HISTORY \+1/);
  git('add', 'DESIGN-HISTORY.md'); git('commit', '-qm', 'design history'); git('push', '-q');
  assert.match(ok('knowledge'), /in sync/);
});

const runDirNow = () => (() => { // the active run's folder (runs are found by status.json; several may be active, one per session)
  const runs = path.join(ROOT, '.team', 'runs');
  const act = fs.readdirSync(runs).filter((n) => { try { return !JSON.parse(fs.readFileSync(path.join(runs, n, 'status.json'), 'utf8')).ended; } catch { return false; } }).sort();
  return path.join(runs, act[act.length - 1]);
})();

test('plan: a worker gets the shared part + its subtask; the manager gets the summary view', () => {
  bad(/No PLAN\.md yet/, 'plan', 'S1');
  fs.writeFileSync(path.join(runDirNow(), 'PLAN.md'), [
    '# Plan: logout', '## Tóm tắt cho bạn', 'USER-SUMMARY', '## Bối cảnh', 'CONTEXT-LINE', '## Chung', 'SHARED-CONTRACT',
    '## Subtasks', '### S1: header button', '- Owner: dev', '- Steps: STEPS-ONE', '### S2: confirm dialog', '- Owner: dev',
    '- Steps: STEPS-TWO', '- Depends on: S1   - Parallel-safe with: none', '- Needs new secret / console / paid service: no',
    '```', '### S9: not a heading inside a fence', '```',
    '### S3: logout test', '- Owner: qa', '- Steps: STEPS-THREE', '- Depends on: S2   - Parallel-safe with: S1',
    '### S4: device check', '- Owner: qa', '- Steps: STEPS-FOUR', '- Depends on: — · Parallel-safe with: S1, S2',
    '### S5: final check', '- Owner: qa', '- Steps: STEPS-FIVE', '- Depends on: S3–S4 · Parallel-safe with: —',
    '## Test plan', 'TEST-PLAN', '## Rủi ro', 'RISK-LINE', '## Manager tự quyết đề xuất', 'MANAGER-CHOICE',
  ].join('\n'));
  const w = ok('plan', 'S1');
  for (const s of ['# Plan: logout', 'CONTEXT-LINE', 'SHARED-CONTRACT', '### S1: header button', 'STEPS-ONE', 'TEST-PLAN', 'RISK-LINE']) assert.ok(w.includes(s), s);
  for (const s of ['USER-SUMMARY', 'STEPS-TWO', 'STEPS-THREE', 'MANAGER-CHOICE']) assert.ok(!w.includes(s), s);
  assert.match(w, /other subtasks: S2, S3, S4, S5/);
  assert.match(ok('plan', 's1,S2'), /STEPS-ONE[\s\S]*STEPS-TWO/);
  // "Depends on" pulls in what a subtask builds on, transitively; "Parallel-safe with" on the same line does not
  const d = ok('plan', 'S3');
  for (const s of ['STEPS-THREE', 'STEPS-TWO', 'STEPS-ONE']) assert.ok(d.includes(s), s);
  assert.match(d, /included because S3 depends on them: S2, S1/);
  const p = ok('plan', 'S2');
  assert.ok(p.includes('STEPS-ONE') && !p.includes('STEPS-THREE'));
  // "·" separator: "—" means none and the Parallel-safe list is not a dependency; "S3–S4" is a range
  const s4 = ok('plan', 'S4');
  assert.ok(!s4.includes('STEPS-ONE') && !s4.includes('STEPS-TWO'), 'S4 has no dependencies');
  assert.match(ok('plan', 'S5'), /included because S5 depends on them: S3, S4, S2, S1/);
  bad(/S7 not in PLAN\.md \(has: S1, S2, S3, S4, S5\)/, 'plan', 'S7');
  // --all: every subtask for reviewer/security, still without the manager-only sections
  const all = ok('plan', '--all');
  for (const s of ['CONTEXT-LINE', 'STEPS-ONE', 'STEPS-THREE', 'STEPS-FIVE', 'RISK-LINE']) assert.ok(all.includes(s), s);
  for (const s of ['USER-SUMMARY', 'MANAGER-CHOICE']) assert.ok(!all.includes(s), s);
  assert.match(all, /all 5 subtasks/);
  const m = ok('plan', '--summary');
  for (const s of ['USER-SUMMARY', '### S1: header button', '- Owner: dev', 'Needs new secret', 'RISK-LINE', 'MANAGER-CHOICE']) assert.ok(m.includes(s), s);
  for (const s of ['CONTEXT-LINE', 'SHARED-CONTRACT', 'STEPS-ONE', 'TEST-PLAN']) assert.ok(!m.includes(s), s);
});

test('usage: tokens per agent from the Claude transcripts of the run', () => {
  const st = JSON.parse(fs.readFileSync(path.join(runDirNow(), 'status.json'), 'utf8'));
  const proj = path.join(HOME, '.claude', 'projects', ROOT.replace(/[^a-zA-Z0-9]/g, '-'));
  const sid = 'sess-usage';
  const later = (s) => new Date(Date.parse(st.created) + s * 1000).toISOString();
  const turn = (id, ts, usage, tools = 1, model = 'claude-opus-5-5') => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model, usage, content: Array.from({ length: tools }, (_, i) => ({ type: 'tool_use', id: `${id}-t${i}`, name: 'Bash', input: {} })) } });
  fs.mkdirSync(path.join(proj, sid, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(proj, `${sid}.jsonl`), [
    turn('m0', new Date(Date.parse(st.created) - 60000).toISOString(), { input_tokens: 999999 }), // before the run: not counted
    turn('m1', later(1), { input_tokens: 10, cache_read_input_tokens: 1000, output_tokens: 100 }),
    turn('m1', later(1), { input_tokens: 10, cache_read_input_tokens: 1000, output_tokens: 100 }), // streamed chunk of m1
    // the manager writes at the 1-hour TTL (2× input)
    turn('m2', later(2), { input_tokens: 10, cache_creation_input_tokens: 400, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 400 }, output_tokens: 50 }, 2),
  ].join('\n') + '\n');
  const sub = path.join(proj, sid, 'subagents');
  fs.writeFileSync(path.join(sub, 'agent-abc123.jsonl'), [
    turn('d1', later(11), { cache_read_input_tokens: 20000, output_tokens: 1000 }),
    turn('d2', later(12), { cache_read_input_tokens: 20000, output_tokens: 1000 }),
    // 6 minutes later: the 5-minute cache expired, the whole context is written again = a cache miss
    turn('d3', later(12 + 360), { cache_creation_input_tokens: 30000, output_tokens: 1000 }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(sub, 'agent-abc123.meta.json'), JSON.stringify({ agentType: 'team:dev' }));
  fs.writeFileSync(path.join(sub, 'agent-q1.jsonl'), turn('q1', later(20), { cache_read_input_tokens: 10000, output_tokens: 500 }, 1, 'claude-sonnet-5-5') + '\n');
  fs.writeFileSync(path.join(sub, 'agent-q1.meta.json'), JSON.stringify({ agentType: 'team:qa' }));
  fs.writeFileSync(path.join(sub, 'agent-xyz789.jsonl'), turn('e1', later(20), { cache_read_input_tokens: 5e6 }) + '\n');
  fs.writeFileSync(path.join(sub, 'agent-xyz789.meta.json'), JSON.stringify({ agentType: 'Explore' }));
  fs.mkdirSync(path.join(runDirNow(), 'workers'), { recursive: true });
  fs.writeFileSync(path.join(runDirNow(), 'workers', 'dev-S1.json'), JSON.stringify({ key: 'dev:S1', role: 'dev', native: true, agentId: 'abc123', status: 'done' }));
  fs.mkdirSync(path.join(HOME, '.ai-agents-team', 'state', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.ai-agents-team', 'state', 'sessions', `${sid}.json`), JSON.stringify({ root: ROOT, via: 'prompt', marked_at: st.created }));
  const o = ok('usage');
  // $/MTok: Opus 5.5 in 4 · out 20 · read 0.20 · write 5 (5m) / 8 (1h); Sonnet 5.5 read 0.10 · out 10
  // manager: m1 = 10*4 + 1000*0.2 + 100*20 = 2240; m2 = 10*4 + 400*8 + 50*20 = 4240 → $0.00648
  assert.match(o, /^manager\s+opus-5-5\s+2\s+1\.5\s.*\$0\.006\s+3%$/m);
  // dev: 2 × (20000*0.2 + 1000*20) + (30000*5 + 1000*20) = 48000 + 170000 → $0.218
  assert.match(o, /^dev:S1\s+opus-5-5\s+3\s+1\.0\s.*\$0\.218\s+95%$/m);
  // qa on Sonnet: 10000*0.1 + 500*10 = 6000 → $0.006 (the same tokens on Opus would be $0.012)
  assert.match(o, /^qa:q1\s+sonnet-5-5\s+1\s+1\.0\s.*\$0\.006\s+3%$/m);
  assert.doesNotMatch(o, /Explore|xyz789/);
  assert.match(o, /total: 6 turns · \$0\.230 at list price \(output 30% · cache read 4% · cache write 66% · uncached input 0%\)/);
  assert.match(o, /cache: writes 30\.0k at 5-minute TTL, 400 at 1-hour TTL · cache misses: 1 \(dev:S1×1:/);
  assert.match(o, /hint: workers average 1\.0 tool calls per turn/);
  assert.match(ok('usage', '--short'), /^\$0\.230 at list price · 6 turns \(workers 1\.0 tool calls\/turn\) · dev 95% · manager 3% · qa 3% · cache misses 1$/m);
});

// ---------------------------------------------------------------- stacks: init works the project's way
test('stacks: gradle flavors and pubspec dependencies parse', async () => {
  const { gradleFlavors, pubspecDeps } = await import('../lib/stacks.mjs');
  assert.deepEqual(gradleFlavors('android {\n  productFlavors {\n    dev { dimension "env" }\n    // old { }\n    prod {\n      dimension "env"\n    }\n  }\n}'), ['dev', 'prod']);
  assert.deepEqual(gradleFlavors('android {\n  productFlavors {\n    create("staging") { dimension = "env" }\n    create("prod") {}\n  }\n}'), ['staging', 'prod']);
  assert.deepEqual(gradleFlavors('android { defaultConfig { } }'), []);
  const deps = pubspecDeps('name: x\ndependencies:\n  flutter:\n    sdk: flutter\n  dio: ^5.0.0\n  my_pkg:\n    path: ../my_pkg\n# c\ndev_dependencies:\n  mockito: any\nflutter:\n  assets:\n    - a/\n');
  assert.deepEqual([...deps].sort(), ['dio', 'mockito', 'my_pkg']);
});

test('stacks: init on a Flutter repo fills the config the Flutter way; onboard and brief follow it', () => {
  const FL = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-flutter-')));
  try {
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(FL, rel)), { recursive: true }); fs.writeFileSync(path.join(FL, rel), text); };
    execFileSync('git', ['init', '-q'], { cwd: FL });
    put('mobile/pubspec.yaml', 'name: shop\ndependencies:\n  flutter:\n    sdk: flutter\n  flutter_bloc: ^8.0.0\n  go_router: ^14.0.0\n  get_it: ^7.0.0\ndev_dependencies:\n  build_runner: ^2.4.0\n');
    put('mobile/pubspec.lock', 'packages: {}\n');
    put('mobile/.fvmrc', '{"flutter":"3.27.0"}\n');
    put('mobile/lib/main.dart', 'void main() {}\n');
    put('mobile/lib/main_dev.dart', 'void main() {}\n');
    put('mobile/lib/models/user.g.dart', '// GENERATED CODE - DO NOT MODIFY BY HAND\n\npart of \'user.dart\';\n');
    put('mobile/lib/models/user.freezed.dart', '// coverage:ignore-file\n// GENERATED CODE - DO NOT MODIFY BY HAND\n');
    put('mobile/lib/di/injection.config.dart', '// GENERATED CODE - DO NOT MODIFY BY HAND\n');
    put('mobile/lib/app.config.dart', 'const apiBase = "https://example.com";\n'); // hand-written, same double extension
    put('mobile/l10n.yaml', 'arb-dir: lib/l10n\noutput-localization-file: app_localizations.dart\n');
    put('mobile/lib/l10n/app_localizations.dart', 'abstract class AppLocalizations {}\n');
    put('mobile/android/app/build.gradle', 'android {\n  productFlavors {\n    dev { dimension "env" }\n    prod { dimension "env" }\n  }\n}\n');
    put('mobile/dart_defines/prod.json', '{"API_URL":"x"}\n');
    put('.vscode/launch.json', '{"configurations":[{"args":["--dart-define-from-file=mobile/config/${env:FLAVOR}.json"]}]}\n');
    put('mobile/config/dev.json', '{}\n');
    const ENVF = { ...ENV, TEAM_PROJECT: FL };
    const t = (...a) => { const r = spawnSync('node', [TEAM, ...a], { cwd: FL, env: ENVF, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };

    const o = t('init');
    assert.match(o, /detected stack: flutter \(app in mobile\/, fvm, flavors dev\|prod, build_runner, bloc\)/);
    const cfg = JSON.parse(fs.readFileSync(path.join(FL, '.team', 'config.json'), 'utf8'));
    assert.equal(cfg.stack.name, 'flutter');
    assert.equal(cfg.commands.test, 'cd mobile && fvm flutter test');
    assert.equal(cfg.commands.install, 'cd mobile && fvm flutter pub get --enforce-lockfile');
    assert.equal(cfg.commands.build, 'cd mobile && fvm flutter build apk --debug --flavor dev -t lib/main_dev.dart');
    assert.equal(cfg.commands.codegen, 'cd mobile && fvm dart run build_runner build --delete-conflicting-outputs');
    const globs = cfg.protected_paths.map((p) => p.glob);
    assert.ok(globs.includes('mobile/**/*.g.dart'), globs.join());
    assert.ok(globs.includes('mobile/**/*.freezed.dart'));
    assert.ok(globs.includes('mobile/lib/di/injection.config.dart'), 'generated file kept exact');
    assert.ok(!globs.includes('mobile/**/*.config.dart'), 'a glob must not cover the hand-written app.config.dart');
    assert.ok(globs.includes('mobile/lib/l10n/app_localizations*.dart'));
    assert.match(cfg.protected_paths.find((p) => p.glob === 'mobile/**/*.g.dart').fix_via, /build_runner/);
    assert.ok(cfg.secret_globs.includes('mobile/dart_defines/**'), cfg.secret_globs.join());
    assert.ok(cfg.secret_globs.includes('mobile/config/*.json'), cfg.secret_globs.join());
    assert.ok(cfg.lanes.qa.includes('**/test/**'));
    assert.match(cfg.notes, /Flavors: dev, prod/);

    const qa = t('onboard', '--role', 'qa');
    assert.match(qa, /## Stack: Flutter, app in `mobile\/`/);
    assert.match(qa, /Never `flutter run`/);
    assert.match(qa, /cd mobile && fvm flutter test > RUN\/logs\/test\.log/);
    assert.match(qa, /adb install -r mobile\/build\/app\/outputs/);
    const dev = t('onboard', '--role', 'dev');
    assert.match(dev, /dart analyze/);
    assert.match(dev, /cd mobile && fvm dart run build_runner build/);
    assert.match(dev, /state bloc, routing go_router, di get_it/);
    assert.doesNotMatch(dev, /node --check <file>/);
    t('start', 'thêm màn hình giỏ hàng');
    assert.match(t('brief'), /^STACK: flutter \(app in mobile\//m);
    assert.match(t('detect'), /config\.json has stack: flutter/);
  } finally { fs.rmSync(FL, { recursive: true, force: true }); }
});

test('stacks: a JS repo gets the JS way; detect proposes, config --from applies, bad stacks are refused', () => {
  assert.match(ok('onboard', '--role', 'dev'), /## Stack: JS\/JavaScript \(npm\)[\s\S]*node --check <file>/);
  assert.match(ok('brief'), /^STACK: js \(npm\)/m);
  const prop = path.join(ROOT, '.team', 'runs', 'stack-proposal.json');
  assert.match(ok('detect', '--out', prop), /stack: js \(npm\)/);
  assert.equal(JSON.parse(fs.readFileSync(prop, 'utf8')).stack.name, 'js');
  assert.match(ok('config', '--from', prop), /config updated: stack/);
  bad(/stack\.name must be/, 'config', '--set', 'stack="cobol"');
});

test('config --set and end', () => {
  ok('config', '--set', 'approval="auto"');
  bad(/plan\|auto\|phase/, 'config', '--set', 'approval="yolo"');
  assert.match(ok('end'), /closed/);
  assert.match(ok('brief'), /No active run/);
});

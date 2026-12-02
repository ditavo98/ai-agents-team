// node --test plugins/team/scripts/test/team.test.mjs
// team.mjs: ledgers refuse bad entries, lint catches broken ones, questions are never asked twice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAM = path.join(SCRIPTS, 'team.mjs');
const REAL_KNOWLEDGE = path.resolve(SCRIPTS, '..', '..', '..', 'knowledge');
let HOME; let ROOT; let K; let ENV;

before(() => {
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'team-home-'));
  ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-proj-')));
  K = path.join(HOME, 'knowledge');
  fs.cpSync(REAL_KNOWLEDGE, K, { recursive: true });
  ENV = { ...process.env, TEAM_TEST_HOME: HOME, TEAM_KNOWLEDGE: K, TEAM_PROJECT: ROOT };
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
  assert.match(o, /^- DEC-G-014 /m);
  assert.match(o, /^- DEC-P-003 /m); // project decisions without Roles reach every role
  assert.match(o, /more decisions are for other roles/);
  // covered by a rule this role does not have (R-SCOPE-3 is dev's) → still shown
  assert.match(ok('onboard', '--role', 'reviewer'), /^- DEC-G-005 /m);
  assert.doesNotMatch(ok('onboard', '--role', 'dev'), /DEC-G-005/);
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
});

test('knowledge: lessons not committed or pushed are listed, with the commands to share them', () => {
  assert.match(ok('knowledge'), /not a git repo/);
  const git = (...a) => execFileSync('git', ['-C', K, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  git('init', '-q'); git('add', 'RULES.md', 'DECISIONS.md'); git('commit', '-qm', 'base');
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
});

test('config --set and end', () => {
  ok('config', '--set', 'approval="auto"');
  bad(/plan\|auto\|phase/, 'config', '--set', 'approval="yolo"');
  assert.match(ok('end'), /closed/);
  assert.match(ok('brief'), /No active run/);
});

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

test('onboard prints contract, role rules, config and decisions', () => {
  const o = ok('onboard', '--role', 'qa');
  assert.match(o, /# CONTRACT/);
  assert.match(o, /R-VERIFY-3/);
  assert.doesNotMatch(o, /R-DESIGN-1/);
  assert.match(o, /commands: .*test=`npm test`/);
  assert.match(o, /DEC-G-001/);
});

test('config --set and end', () => {
  ok('config', '--set', 'approval="auto"');
  bad(/plan\|auto\|phase/, 'config', '--set', 'approval="yolo"');
  assert.match(ok('end'), /closed/);
  assert.match(ok('brief'), /No active run/);
});

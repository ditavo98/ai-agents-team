// node --test plugins/team/scripts/test/graph.test.mjs
// The code graph (lib/graph.mjs, DEC-G-040): JS/TS projects only. Built once at init and kept; each run gets a copy
// brought up to date with its own worktree before every answer. graphify is a stub that records its calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAM = path.join(SCRIPTS, 'team.mjs');
const GUARD = path.join(SCRIPTS, 'guard.mjs');
const KNOWLEDGE = path.resolve(SCRIPTS, '..', '..', '..', 'knowledge');
const STUB = `#!/usr/bin/env node
const fs = require('fs'); const path = require('path'); const a = process.argv.slice(2); const e = process.env;
fs.appendFileSync(e.STUB_LOG, JSON.stringify({ a, cwd: process.cwd(), out: e.GRAPHIFY_OUT, noRefresh: e.GRAPHIFY_NO_AUTO_REFRESH }) + '\\n');
if (a[0] === 'update') {
  if (e.STUB_UPDATE_FAILS) { console.error('  warning: noise'); console.error('error: disk is full'); process.exit(1); }
  for (const f of ['graph.json', 'manifest.json']) fs.writeFileSync(path.join(e.GRAPHIFY_OUT, f), '{}');
  fs.writeFileSync(path.join(e.GRAPHIFY_OUT, '.graphify_root'), process.cwd()); console.log('Rebuilt: 12 nodes, 34 edges, 2 communities'); process.exit(0);
}
if (a[1] === 'Twice') { console.log("Ambiguous: 'Twice' matches 2 nodes"); process.exit(3); }
if (a[1] === 'Ghost') { console.error("No node matching 'Ghost' found."); process.exit(4); }
if (a[1] === 'Crash') { console.error('Traceback: boom'); process.exit(1); }
console.log('NODE ' + a[1] + ' [src=src/app.js loc=L1]');
`;
let TMP; let ROOT; let ENV; let LOG;

const project = (name, files) => {
  const root = path.join(TMP, name);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); }
  const git = (...a) => execFileSync('git', a, { cwd: root });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@example.com'); git('config', 'commit.gpgsign', 'false');
  git('add', '.'); git('commit', '-qm', 'base');
  return root;
};
before(() => {
  TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-graph-')));
  LOG = path.join(TMP, 'calls.jsonl');
  const bin = path.join(TMP, 'graphify.cjs');
  fs.writeFileSync(bin, STUB, { mode: 0o755 });
  ROOT = project('js', { 'package.json': '{"scripts":{"test":"node --test"}}', 'src/app.js': 'export const a = 1;\n' });
  ENV = { ...process.env, TEAM_TEST_HOME: path.join(TMP, 'home'), TEAM_KNOWLEDGE: KNOWLEDGE, TEAM_SESSION: 'sess-graph', TEAM_GRAPHIFY_BIN: bin, STUB_LOG: LOG };
  fs.mkdirSync(ENV.TEAM_TEST_HOME);
  for (const k of ['TEAM_ROLE', 'TEAM_RUN', 'TEAM_PROJECT', 'CLAUDE_CODE_SESSION_ID', 'STUB_UPDATE_FAILS']) delete ENV[k];
});
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const run = (args, { env = {}, root = ROOT } = {}) => spawnSync('node', [TEAM, ...args], { cwd: root, env: { ...ENV, TEAM_PROJECT: root, ...env }, encoding: 'utf8' });
const ok = (args, o) => { const r = run(args, o); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };
const bad = (re, args, o) => { const r = run(args, o); assert.notEqual(r.status, 0, `expected failure: ${args.join(' ')}`); assert.match(r.stderr, re); };
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const reset = () => fs.rmSync(LOG, { force: true });
const graphs = () => path.join(ROOT, '.team', 'state', 'graph');
const runId = () => fs.readdirSync(path.join(ROOT, '.team', 'runs')).sort().pop();
const MISSING = { env: { TEAM_GRAPHIFY_BIN: '/nonexistent/graphify' } };

test('init builds the project graph once and keeps it; without graphify it asks for the install, and init again builds it', () => {
  assert.match(ok(['init'], MISSING), /code graph: NOT built, graphify is not installed.*ASK THE USER to install it now: uv tool install graphifyy/);
  assert.match(ok(['init']), /already exists[\s\S]*code graph: built in \d+s \(12 nodes, 34 edges\), kept in \.team\/state\/graph\/project/);
  assert.deepEqual(calls(), [{ a: ['update', '.', '--force'], cwd: ROOT, out: path.join(graphs(), 'project'), noRefresh: '1' }]);
  reset();
  assert.doesNotMatch(ok(['init']), /code graph/);
  assert.deepEqual(calls(), [], 'never built twice');
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, '.team', 'config.json'), 'utf8')).graph, 'auto');
  bad(/graph must be "auto"/, ['config', '--set', 'graph=true']);
  assert.match(ok(['graph', 'query', 'header']), /^NODE header/, 'the project graph answers with no run active');
  assert.deepEqual(calls().map((c) => [c.a[0], c.cwd]), [['update', ROOT], ['query', ROOT]]);
  reset();
});

test('a Flutter project never uses the graph, even with graphify installed', () => {
  const root = project('flutter', { 'pubspec.yaml': 'name: x\ndependencies:\n  flutter:\n    sdk: flutter\n', 'lib/main.dart': 'void main() {}\n' });
  const o = { root, env: { TEAM_SESSION: 'sess-flutter' } };
  assert.doesNotMatch(ok(['init'], o), /code graph/);
  assert.doesNotMatch(ok(['start', 'thêm màn hình'], o), /code graph/);
  assert.doesNotMatch(ok(['onboard', '--role', 'architect'], o), /graph query/);
  assert.match(ok(['graph', 'status'], o), /off \(only for JS\/TS projects \(this one: flutter\)\)/);
  bad(/only for JS\/TS projects/, ['graph', 'query', 'main'], o);
  assert.deepEqual(calls(), []);
});

test('start refreshes the project graph and gives the run its own copy, outside the project tree', () => {
  fs.writeFileSync(path.join(graphs(), 'project', 'marker.txt'), 'from the project graph');
  assert.match(ok(['start', 'sửa header']), /code graph ready \(\d+s\)/);
  const wt = path.join(ROOT, '.team', 'worktrees', runId());
  const dir = path.join(graphs(), runId());
  assert.deepEqual(calls().map((c) => [c.a, c.cwd, c.out]), [[['update', '.'], ROOT, path.join(graphs(), 'project')], [['update', '.'], wt, dir]]);
  assert.equal(fs.readFileSync(path.join(dir, 'marker.txt'), 'utf8'), 'from the project graph');
  assert.equal(fs.readFileSync(path.join(dir, '.graphify_root'), 'utf8'), wt);
  assert.equal(fs.existsSync(path.join(dir, 'team.json')), false);
  assert.deepEqual(fs.readdirSync(graphs()).sort(), [runId(), 'project'].sort(), 'no temporary folder left');
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), '');
});

test('the copy names the worktree as its root before graphify reads it, or deleted files would stay in the graph', async () => {
  const { updateRunGraph } = await import('../lib/graph.mjs');
  const old = { ...process.env };
  Object.assign(process.env, ENV, { STUB_UPDATE_FAILS: '1' }); // the stub writes nothing: what is there is the copy
  try {
    const wt = path.join(ROOT, '.team', 'worktrees', runId());
    updateRunGraph(ROOT, 'copy-check', wt);
    assert.equal(fs.readFileSync(path.join(graphs(), 'copy-check', '.graphify_root'), 'utf8'), wt);
  } finally { for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k]; Object.assign(process.env, old); fs.rmSync(path.join(graphs(), 'copy-check'), { recursive: true, force: true }); }
});

test('graph: refreshed before every answer; no match and ambiguous names are answers; bad input is refused', () => {
  reset();
  const graph = path.join(ROOT, '.team', 'state', 'graph', runId(), 'graph.json');
  assert.match(ok(['graph', 'query', 'header', 'menu', '--budget', '500']), /^NODE header menu \[src=/);
  assert.deepEqual(calls().map((c) => c.a), [['update', '.'], ['query', 'header menu', '--budget', '500', '--graph', graph]]);
  assert.match(ok(['graph', 'explain', 'Twice']), /Ambiguous/);
  assert.match(ok(['graph', 'affected', 'Ghost']), /No node matching[\s\S]*grep for it/);
  bad(/graphify explain failed: Traceback: boom\. Search the code instead/, ['graph', 'explain', 'Crash']);
  bad(/Usage: graph query/, ['graph', 'query']);
  bad(/Usage: graph query/, ['graph', 'path', 'OnlyOne']);
  bad(/Usage: graph query/, ['graph', 'install']);
  bad(/does not take --graph/, ['graph', 'query', 'x', '--graph', '/etc/passwd']);
  bad(/whole number/, ['graph', 'query', 'x', '--budget', 'lots']);
});

test('graph: a failed refresh answers from the old graph and says so; with no graph it points to grep', () => {
  const fails = { env: { STUB_UPDATE_FAILS: '1' } };
  assert.match(ok(['graph', 'query', 'header'], fails), /^WARNING: graph not refreshed \(error: disk is full\)[\s\S]*NODE header/);
  fs.rmSync(graphs(), { recursive: true });
  bad(/code graph not built \(error: disk is full\)\. Search the code instead \(grep\)/, ['graph', 'query', 'header'], fails);
  assert.match(ok(['graph', 'query', 'header']), /^NODE header/, 'built at the next question');
});

test('onboard tells the roles that explore code, only when the graph can be used; the guard lets read-only roles ask', () => {
  for (const role of ['architect', 'dev', 'reviewer']) assert.match(ok(['onboard', '--role', role]), /## Stack: JS[\s\S]*graph query[\s\S]*map, not evidence/);
  for (const role of ['qa', 'security', 'designer']) assert.doesNotMatch(ok(['onboard', '--role', role]), /graph query/);
  assert.doesNotMatch(ok(['onboard', '--role', 'architect'], MISSING), /graph query/);
  ok(['config', '--set', 'graph=false']);
  assert.doesNotMatch(ok(['onboard', '--role', 'architect']), /graph query/);
  bad(/switched off in \.team\/config\.json/, ['graph', 'query', 'header']);
  ok(['config', '--set', 'graph="auto"']);
  const wt = path.join(ROOT, '.team', 'worktrees', runId());
  for (const role of ['architect', 'reviewer', 'dev']) {
    const r = spawnSync('node', [GUARD, 'pre'], {
      input: JSON.stringify({ cwd: wt, session_id: 'sess-graph', agent_type: `team:${role}`, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `node "${TEAM}" graph query "header menu"; node "${TEAM}" graph affected "Header"` } }),
      env: { ...ENV, TEAM_PROJECT: ROOT }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /"deny"/, role);
  }
});

test('usage counts the questions each worker asked', async () => {
  const { transcriptUsage } = await import('../lib/usage.mjs');
  const f = path.join(TMP, 't.jsonl');
  const line = (id, tool, command) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-16T00:00:00Z', message: { id, model: 'claude-opus-5-5', usage: { output_tokens: 1 }, content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command } }] } });
  fs.writeFileSync(f, [
    line('m1', 't1', `node "${TEAM}" graph query "a b"; node "$TEAM" graph affected "C"`),
    line('m1', 't1', `node "${TEAM}" graph query "a b"; node "$TEAM" graph affected "C"`), // the same call, streamed twice
    line('m2', 't2', 'node "$TEAM" graph status; git log --graph query'),
    line('m3', 't3', 'grep -rn "graph query " docs'),
  ].join('\n') + '\n');
  assert.equal(transcriptUsage(f).graph, 2);
});

test('end keeps the graphs; worktree prune removes the run\'s copy with its worktree, never the project graph', () => {
  ok(['init']); // built again after the test above deleted it
  const id = runId();
  ok(['graph', 'query', 'header']);
  ok(['end']);
  assert.ok(fs.existsSync(path.join(graphs(), id, 'graph.json')));
  assert.match(ok(['worktree', 'prune']), /removed /);
  assert.equal(fs.existsSync(path.join(graphs(), id)), false);
  assert.ok(fs.existsSync(path.join(graphs(), 'project', 'graph.json')));
});

test('the project graph is read in full again after a week, and from zero when the repo moved', () => {
  const mark = path.join(graphs(), 'project', 'team.json');
  const ask = () => { reset(); ok(['graph', 'query', 'header']); return calls()[0].a.includes('--force'); };
  assert.equal(ask(), false);
  fs.writeFileSync(mark, JSON.stringify({ root: ROOT, full_at: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString() }));
  assert.equal(ask(), true);
  assert.equal(ask(), false);
  fs.writeFileSync(mark, JSON.stringify({ root: '/old/place', full_at: new Date().toISOString() }));
  fs.writeFileSync(path.join(graphs(), 'project', 'old.txt'), 'x');
  assert.equal(ask(), true);
  assert.equal(fs.existsSync(path.join(graphs(), 'project', 'old.txt')), false);
});

test('start goes on without a graph when the build fails', () => {
  assert.match(ok(['start', 'sửa footer'], { env: { STUB_UPDATE_FAILS: '1' } }), /NOTE: code graph not ready \(error: disk is full\)[\s\S]*\[team\] active run/);
  ok(['end']);
});

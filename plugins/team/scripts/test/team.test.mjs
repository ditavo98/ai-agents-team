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

const runDirNow = () => path.join(ROOT, '.team', 'runs', fs.readFileSync(path.join(ROOT, '.team', 'runs', 'CURRENT'), 'utf8').trim());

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

test('config --set and end', () => {
  ok('config', '--set', 'approval="auto"');
  bad(/plan\|auto\|phase/, 'config', '--set', 'approval="yolo"');
  assert.match(ok('end'), /closed/);
  assert.match(ok('brief'), /No active run/);
});

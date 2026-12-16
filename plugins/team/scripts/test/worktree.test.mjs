// node --test plugins/team/scripts/test/worktree.test.mjs
// One git worktree + branch per run (DEC-G-038), the guard keeps workers in it, and `ship` commits, merges the
// latest base (stopping on a conflict or an overlap until qa re-verifies), pushes and opens the PR (DEC-G-039).
// A real repo with a bare "origin"; `gh` is a stub that records its calls.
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
const MGR = 'sess-wt-manager';
const APP = ['export const a = 1;', 'export const b = 2;', 'export const c = 3;', 'export const d = 4;', 'export const e = 5;', ''].join('\n');

let HOME; let ROOT; let REMOTE; let ENV; let RUN; let WT; let BRANCH;

before(() => {
  HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-wt-home-')));
  ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-wt-proj-')));
  REMOTE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'team-wt-remote-')));
  const gh = path.join(HOME, 'gh');
  fs.writeFileSync(gh, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const d = process.env.GH_STUB_DIR;
fs.appendFileSync(d + '/gh.log', a.join(' ') + '\\n');
const head = a[a.indexOf('--head') + 1] || ''; const mark = d + '/pr-' + head.replace(/\\W+/g, '-');
if (a[0] === 'pr' && a[1] === 'list') process.stdout.write(fs.existsSync(mark) ? 'https://github.com/acme/demo/pull/7\\n' : '\\n');
else if (a[0] === 'pr' && a[1] === 'create') { fs.writeFileSync(mark, ''); process.stdout.write('Creating pull request\\nhttps://github.com/acme/demo/pull/7\\n'); }
else if (a[0] === 'pr' && a[1] === 'view') process.stdout.write(fs.existsSync(d + '/merged') ? 'MERGED\\n' : 'OPEN\\n');
else process.exit(1);
`);
  fs.chmodSync(gh, 0o755);
  ENV = { ...process.env, TEAM_TEST_HOME: HOME, TEAM_KNOWLEDGE: KNOWLEDGE, TEAM_PROJECT: ROOT, TEAM_GH_BIN: gh, GH_STUB_DIR: HOME, TEAM_SESSION: MGR, TEAM_GRAPHIFY_BIN: '/nonexistent/graphify' };
  delete ENV.TEAM_ROLE; delete ENV.CLAUDE_CODE_SESSION_ID;
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', REMOTE]);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com'); git('config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(ROOT, 'src', 'generated'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'src', 'app.ts'), APP);
  fs.writeFileSync(path.join(ROOT, 'src', 'generated', 'api.ts'), 'export {};\n');
  fs.writeFileSync(path.join(ROOT, 'README.md'), '# demo\n');
  fs.writeFileSync(path.join(ROOT, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(ROOT, '.gitignore'), '.env\n');
  fs.writeFileSync(path.join(ROOT, '.env'), 'API_URL=http://localhost\n');
  git('add', '.'); git('commit', '-qm', 'base');
  git('remote', 'add', 'origin', REMOTE); git('push', '-q', '-u', 'origin', 'main');
  ok('init');
  ok('config', '--set', 'protected_paths=[{"glob":"src/generated/**","why":"codegen","fix_via":"npm run codegen"}]');
  ok('config', '--set', 'git.copy=[".env"]');
});
after(() => { for (const d of [HOME, ROOT, REMOTE]) fs.rmSync(d, { recursive: true, force: true }); });

function git(...args) { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); }
function gitIn(dir, ...args) { return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim(); }
function run(args, o = {}) { return spawnSync('node', [TEAM, ...args], { cwd: o.cwd || ROOT, env: o.env || ENV, encoding: 'utf8' }); }
function ok(...args) { const r = run(args); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; }
function bad(re, ...args) { const r = run(args); assert.notEqual(r.status, 0, `expected failure: ${args.join(' ')}`); assert.match(r.stderr, re); }
function pre(session, agent, tool, toolInput, cwd = ROOT) {
  const r = spawnSync('node', [GUARD, 'pre'], {
    input: JSON.stringify({ cwd, session_id: session, agent_type: agent || undefined, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput }),
    env: ENV, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return { allow: true };
  const d = JSON.parse(r.stdout).hookSpecificOutput;
  return { allow: d.permissionDecision !== 'deny', reason: d.permissionDecisionReason };
}
const w = (role, tool, input, cwd) => (role === 'manager' ? pre(MGR, null, tool, input, cwd) : pre('sess-wt-w', `team:${role}`, tool, input, cwd));
const denies = (r, code, re) => { assert.equal(r.allow, false, `expected deny ${code}`); assert.match(r.reason, new RegExp(`\\[team guard ${code}\\]`)); if (re) assert.match(r.reason, re); };
const allows = (r) => assert.equal(r.allow, true, r.reason);
/** What a qa round looks like once the hooks recorded it (RUN/workers/<key>.json): it ended after ship stopped. */
function qaPassed(key) {
  const stopped = Date.parse(JSON.parse(fs.readFileSync(path.join(RUN, 'status.json'), 'utf8')).ship.at);
  fs.mkdirSync(path.join(RUN, 'workers'), { recursive: true });
  fs.writeFileSync(path.join(RUN, 'workers', `${key}.json`), JSON.stringify({
    key, role: 'qa', native: true, status: 'done', result: 'ok', summary: 'ACCEPT pass', ended: new Date(Math.max(Date.now(), stopped + 1)).toISOString(),
  }));
}
/** The base branch moves on: someone merged other work into origin/main. */
function baseMoves(file, content, msg) {
  fs.writeFileSync(path.join(ROOT, file), content);
  git('add', file); git('commit', '-qm', msg); git('push', '-q', 'origin', 'main');
}

test('start: the run gets its own worktree + branch from the current branch; the main checkout stays clean', () => {
  fs.writeFileSync(path.join(ROOT, 'notes.txt'), 'my own work\n'); // the user's uncommitted work in the main checkout
  const o = ok('start', 'thêm nút đăng xuất');
  const m = /WORKTREE: (\S+) · branch (team\/\S+) from main@\w+ → PR into main · copied \.env/.exec(o);
  assert.ok(m, o);
  [, WT, BRANCH] = m;
  RUN = /RUN: (\S+)/.exec(o)[1];
  assert.equal(WT, path.join(ROOT, '.team', 'worktrees', path.basename(RUN)));
  assert.match(o, /NOTE: the main checkout has 1 uncommitted change\(s\) \(notes\.txt\)/);
  assert.equal(gitIn(WT, 'branch', '--show-current'), BRANCH);
  assert.equal(fs.readFileSync(path.join(WT, '.env'), 'utf8'), 'API_URL=http://localhost\n');
  assert.equal(fs.existsSync(path.join(WT, 'notes.txt')), false);
  assert.match(fs.readFileSync(path.join(ROOT, '.git', 'info', 'exclude'), 'utf8'), /^\.team\/worktrees\/$/m);
  const status = git('status', '--porcelain', '--untracked-files=all').split('\n');
  assert.ok(status.includes('?? notes.txt'), status.join('\n'));
  assert.ok(!status.some((l) => l.includes('.team/worktrees')), status.join('\n')); // the worktree is invisible to the main checkout
  fs.rmSync(path.join(ROOT, 'notes.txt'));
});

test('workers learn the code root; team.mjs run from inside the worktree finds the main project', () => {
  assert.match(ok('onboard', '--role', 'dev'), new RegExp(`code root: ${WT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(ok('brief-template', 'qa'), /^CODE ROOT: .*worktrees/m);
  const r = run(['brief'], { cwd: path.join(WT, 'src'), env: { ...ENV, TEAM_PROJECT: '' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /thêm nút đăng xuất/);
  assert.match(r.stdout, /WORKTREE: /);
});

test('guard: workers read, write and build only in the run\'s worktree; the manager reads no code there', () => {
  pre(MGR, null, 'Bash', { command: `node "${TEAM}" resume` }); // mark the manager session the way the hook does
  const main = (p) => path.join(ROOT, p); const tree = (p) => path.join(WT, p);
  denies(w('dev', 'Edit', { file_path: main('src/app.ts') }), 'G5', new RegExp(`write ${tree('src/app.ts').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} instead`));
  allows(w('dev', 'Edit', { file_path: tree('src/app.ts') }));
  denies(w('dev', 'Edit', { file_path: tree('src/generated/api.ts') }), 'G4');
  denies(w('dev', 'Edit', { file_path: tree('.team/DECISIONS.md') }), 'G5');
  allows(w('qa', 'Write', { file_path: tree('src/app.test.ts') }));
  denies(w('qa', 'Edit', { file_path: tree('src/app.ts') }), 'G5');
  denies(w('reviewer', 'Write', { file_path: tree('src/app.ts') }), 'G5');
  allows(w('reviewer', 'Write', { file_path: path.join(RUN, 'review', 'review-1.md') }));
  denies(w('dev', 'Read', { file_path: main('src/app.ts') }), 'G5', /git worktree/);
  denies(w('architect', 'Grep', { pattern: 'x' }), 'G5'); // no path = the main checkout
  allows(w('architect', 'Grep', { pattern: 'x', path: WT }));
  allows(w('dev', 'Read', { file_path: tree('src/app.ts') }));
  denies(w('dev', 'Read', { file_path: tree('.env') }), 'G3');
  denies(w('manager', 'Read', { file_path: tree('src/app.ts') }), 'G5');
  denies(w('manager', 'Edit', { file_path: tree('src/app.ts') }), 'G5');
  allows(w('manager', 'Read', { file_path: path.join(RUN, 'status.json') }));
  // shell: builds and tests run in the worktree, writes land there
  denies(w('qa', 'Bash', { command: 'npm test > /tmp/t.log' }), 'G5', /cd ".*worktrees/);
  allows(w('qa', 'Bash', { command: `cd "${WT}" && npm test > "${RUN}/logs/test.log" 2>&1` }));
  allows(w('qa', 'Bash', { command: 'flutter devices' })); // reads no project files: fine from anywhere
  denies(w('dev', 'Bash', { command: `echo x > ${main('src/new.ts')}` }), 'G5');
  allows(w('dev', 'Bash', { command: `echo x > ${tree('src/new.ts')}` }));
  // ship, worktree and approve are the manager's
  denies(w('dev', 'Bash', { command: `node "${TEAM}" ship --message x` }), 'G5', /manager's/);
  denies(w('reviewer', 'Bash', { command: `node "${TEAM}" approve push --quote "ok"` }), 'G5');
  allows(w('manager', 'Bash', { command: `node "${TEAM}" ship --message "Add logout"` }));
  // another run's worktree is off limits
  fs.mkdirSync(path.join(ROOT, '.team', 'worktrees', 'other-run', 'src'), { recursive: true });
  denies(w('dev', 'Edit', { file_path: path.join(ROOT, '.team', 'worktrees', 'other-run', 'src', 'app.ts') }), 'G5', /another run/);
  fs.rmSync(path.join(ROOT, '.team', 'worktrees', 'other-run'), { recursive: true });
});

test('ship: refuses a missing message or an AI trailer, keeps secrets and build output out, pushes and opens the PR', () => {
  fs.writeFileSync(path.join(WT, 'src', 'app.ts'), APP.replace('export const a = 1;', 'export const a = 10; // logout'));
  fs.writeFileSync(path.join(WT, 'src', 'logout.ts'), 'export const logout = () => {};\n');
  fs.mkdirSync(path.join(WT, 'android'), { recursive: true });
  fs.writeFileSync(path.join(WT, 'android', 'key.properties'), 'storePassword=x\n');
  fs.mkdirSync(path.join(WT, 'build'), { recursive: true });
  fs.writeFileSync(path.join(WT, 'build', 'out.js'), '//\n');
  bad(/--message/, 'ship');
  bad(/AI attribution/, 'ship', '--message', 'Add logout\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  const asWorker = run(['ship', '--message', 'x'], { env: { ...ENV, TEAM_ROLE: 'dev' } }); // a CLI worker
  assert.notEqual(asWorker.status, 0);
  assert.match(asWorker.stderr, /manager's/);
  const o = ok('ship', '--message', 'Added: logout button');
  assert.match(o, /not committed: .*android\/key\.properties \(secret\).*build\/out\.js \(build output\)/);
  assert.match(o, /committed 2 file\(s\)/);
  assert.match(o, /SHIP: done · PR https:\/\/github\.com\/acme\/demo\/pull\/7/);
  const files = gitIn(REMOTE, 'show', '--name-only', '--format=', BRANCH).split('\n').sort();
  assert.deepEqual(files, ['src/app.ts', 'src/logout.ts']);
  const log = fs.readFileSync(path.join(HOME, 'gh.log'), 'utf8');
  assert.match(log, new RegExp(`pr create --base main --head ${BRANCH} --title Added: logout button --body-file`));
  assert.doesNotMatch(fs.readFileSync(path.join(RUN, 'pr-body.md'), 'utf8'), /claude|generated with/i);
  assert.match(ok('brief'), /PR: https:\/\/github\.com\/acme\/demo\/pull\/7\nSHIP: done/);
});

test('ship: a conflict with the base stops the push; dev resolves it (base wins), qa re-verifies, ship finishes the merge', () => {
  baseMoves('src/app.ts', APP.replace('export const a = 1;', 'export const a = 2; // pricing'), 'Update: pricing');
  fs.writeFileSync(path.join(WT, 'src', 'app.ts'), APP.replace('export const a = 1;', 'export const a = 11; // logout confirm'));
  const o = ok('ship', '--message', 'Added: logout confirm');
  assert.match(o, /SHIP: conflict/);
  assert.match(o, /conflict with this run in: src\/app\.ts/);
  const note = fs.readFileSync(path.join(RUN, 'ship.md'), 'utf8');
  assert.match(note, /- src\/app\.ts/);
  assert.match(note, /Update: pricing/);
  assert.match(ok('brief'), /SHIP: conflict · src\/app\.ts/);
  assert.match(ok('ship'), /Conflict markers are still in: src\/app\.ts/);
  // dev MODE merge: keep the base side (a = 2), re-apply the feature on top
  fs.writeFileSync(path.join(WT, 'src', 'app.ts'), APP.replace('export const a = 1;', 'export const a = 2; // pricing') + 'export const logoutConfirm = true;\n');
  bad(/qa has not re-verified/, 'ship');
  qaPassed('qa-verify-merge');
  const o2 = ok('ship');
  assert.match(o2, /re-verified by qa-verify-merge \(ok\)/);
  assert.match(o2, /merge completed/);
  assert.match(o2, /SHIP: done · PR https:\/\/github\.com\/acme\/demo\/pull\/7/);
  execFileSync('git', ['merge-base', '--is-ancestor', 'main', BRANCH], { cwd: REMOTE }); // the base is in the branch
  assert.match(gitIn(REMOTE, 'show', `${BRANCH}:src/app.ts`), /a = 2; \/\/ pricing[\s\S]*logoutConfirm/);
  assert.equal(fs.readFileSync(path.join(HOME, 'gh.log'), 'utf8').match(/pr create/g).length, 1); // the open PR is reused
});

test('ship: a clean merge that touches the run\'s files needs a qa round before the push', () => {
  // another line of the same file: git merges it cleanly, but the run's code may now behave differently
  baseMoves('src/app.ts', fs.readFileSync(path.join(ROOT, 'src', 'app.ts'), 'utf8').replace('export const c = 3;', 'export const c = 30;'), 'Update: c');
  fs.writeFileSync(path.join(WT, 'src', 'logout.ts'), 'export const logout = () => true;\n');
  const o = ok('ship', '--message', 'Fixed: logout result');
  assert.match(o, /SHIP: needs-verify/);
  assert.match(o, /change files this run changed too: src\/app\.ts/);
  bad(/qa has not re-verified/, 'ship');
  qaPassed('qa-verify-base');
  assert.match(ok('ship'), /SHIP: done/);
  assert.match(gitIn(REMOTE, 'show', `${BRANCH}:src/app.ts`), /c = 30;[\s\S]*logoutConfirm/);
});

test('ship: with git.auto_pr off the push waits for the user\'s approval', () => {
  ok('config', '--set', 'git.auto_pr=false');
  fs.writeFileSync(path.join(WT, 'README.md'), '# demo\n\nLogout lives in the header.\n');
  assert.match(ok('ship', '--message', 'Update: readme'), /SHIP: approval-needed/);
  ok('approve', 'push', '--match', BRANCH, '--quote', 'ok push đi');
  assert.match(ok('ship'), /SHIP: done/);
  assert.match(gitIn(REMOTE, 'show', `${BRANCH}:README.md`), /Logout lives in the header/);
  ok('config', '--set', 'git.auto_pr=true');
});

test('end keeps the worktree while the PR is open; prune removes it once the PR is merged', () => {
  for (const d of ['android', 'build']) fs.rmSync(path.join(WT, d), { recursive: true }); // left out of the commits on purpose (secret, build output)
  assert.match(ok('end'), /worktree kept at .* while PR https:\/\/github\.com\/acme\/demo\/pull\/7 is open/);
  assert.match(ok('worktree', 'list'), new RegExp(`${path.basename(RUN)} · ${BRANCH} · ended \\(done\\) · clean · PR`));
  assert.match(ok('worktree', 'prune'), /kept .*PR not merged/);
  assert.ok(fs.existsSync(WT));
  fs.writeFileSync(path.join(HOME, 'merged'), '');
  assert.match(ok('worktree', 'prune', '--dry-run'), /would remove/);
  assert.match(ok('worktree', 'prune'), /removed .*worktrees/);
  assert.equal(fs.existsSync(WT), false);
});

test('the base is the branch the main checkout is on (or --base); --no-worktree works the old way', () => {
  git('checkout', '-q', '-b', 'apps/dogmate');
  const o = ok('start', 'đổi màu nút');
  assert.match(o, /branch team\/\S+ from apps\/dogmate@\w+ → PR into apps\/dogmate/);
  ok('end', '--status', 'cancelled');
  git('checkout', '-q', 'main');
  assert.match(ok('start', 'đổi icon', '--base', 'apps/dogmate'), /PR into apps\/dogmate/);
  ok('end', '--status', 'cancelled');
  const o2 = ok('start', 'sửa typo', '--no-worktree');
  assert.match(o2, /WORKTREE: none \(started with --no-worktree\)/);
  bad(/no worktree/, 'ship', '--message', 'x');
  ok('end', '--status', 'cancelled');
});

test('config: git keys are validated', () => {
  bad(/git\.copy/, 'config', '--set', 'git.copy=["../secrets/.env"]');
  bad(/git\.auto_pr must be true or false/, 'config', '--set', 'git.auto_pr="yes"');
  assert.match(ok('lint'), /0 error/);
});

test('parallel: any number of sessions run their own task at once, each in its own worktree, each with its own PR', () => {
  const as = (sid, ...args) => { const r = run(args, { env: { ...ENV, TEAM_SESSION: sid } }); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };
  const asBad = (sid, re, ...args) => { const r = run(args, { env: { ...ENV, TEAM_SESSION: sid } }); assert.notEqual(r.status, 0, args.join(' ')); assert.match(r.stderr, re); };
  const started = ['chat-a', 'chat-b', 'chat-c'].map((sid, i) => {
    const o = as(sid, 'start', ['thêm dark mode', 'sửa lỗi đăng nhập', 'thêm dark mode'][i]);
    return { sid, id: /\[team\] active run (\S+)/.exec(o)[1], wt: /WORKTREE: (\S+)/.exec(o)[1], branch: /branch (team\/\S+)/.exec(o)[1] };
  });
  const [a, b, c] = started;
  assert.equal(new Set(started.map((r) => r.id)).size, 3); // the same task twice in one minute still gets two runs
  for (const r of started) assert.ok(fs.existsSync(r.wt));
  // each session sees its own run, and knows the others exist
  const ba = as(a.sid, 'brief');
  assert.match(ba, new RegExp(`active run ${a.id}`));
  assert.match(ba, new RegExp(`OTHER RUNS ACTIVE .*${b.id}`));
  assert.match(as(b.sid, 'brief'), new RegExp(`active run ${b.id}`));
  asBad(a.sid, /still active in this session.*new session/, 'start', 'one more');
  // a session tied to none of them must say which one
  assert.match(as('chat-x', 'brief'), /No run tied to this session\. Active runs/);
  asBad('chat-x', /3 runs are active .*--run-id/, 'set', 'next', 'x');
  assert.match(as('chat-x', 'brief', '--run-id', b.id), new RegExp(`active run ${b.id}`));
  // the guard knows each worker's run from its session, and keeps runs apart
  const dev = (sid, file) => pre(sid, 'team:dev', 'Edit', { file_path: file });
  allows(dev(a.sid, path.join(a.wt, 'src', 'app.ts')));
  denies(dev(a.sid, path.join(b.wt, 'src', 'app.ts')), 'G5', /another run/);
  allows(dev(b.sid, path.join(b.wt, 'src', 'app.ts')));
  denies(dev(b.sid, path.join(ROOT, 'src', 'app.ts')), 'G5', new RegExp(b.id));
  // a host whose shell knows no session id: the guard ties the session from `start`'s output
  spawnSync('node', [GUARD, 'post'], {
    input: JSON.stringify({ session_id: 'chat-d', cwd: ROOT, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: `node "${TEAM}" start "y"` }, tool_response: { stdout: `[team] active run ${c.id}\n` } }),
    env: ENV, encoding: 'utf8',
  });
  allows(pre('chat-d', 'team:dev', 'Edit', { file_path: path.join(c.wt, 'src', 'app.ts') }));
  denies(pre('chat-d', 'team:dev', 'Edit', { file_path: path.join(a.wt, 'src', 'app.ts') }), 'G5');
  // an approval belongs to its run
  ok('config', '--set', 'git.auto_pr=false');
  as(a.sid, 'approve', 'push', '--quote', 'push đi');
  fs.writeFileSync(path.join(b.wt, 'src', 'login.ts'), 'export const login = () => true;\n');
  assert.match(as(b.sid, 'ship', '--message', 'Fixed: login'), /SHIP: approval-needed/);
  ok('config', '--set', 'git.auto_pr=true');
  // both ship: two branches, two PRs, each into the branch it started from
  fs.writeFileSync(path.join(a.wt, 'src', 'theme.ts'), 'export const dark = true;\n');
  assert.match(as(a.sid, 'ship', '--message', 'Added: dark mode'), /SHIP: done · PR/);
  assert.match(as(b.sid, 'ship'), /SHIP: done · PR/);
  const log = fs.readFileSync(path.join(HOME, 'gh.log'), 'utf8');
  for (const r of [a, b]) assert.match(log, new RegExp(`pr create --base main --head ${r.branch} `));
  assert.equal(gitIn(REMOTE, 'show', '--name-only', '--format=', a.branch), 'src/theme.ts');
  assert.equal(gitIn(REMOTE, 'show', '--name-only', '--format=', b.branch), 'src/login.ts');
  for (const r of started) as(r.sid, 'end');
  assert.match(as(a.sid, 'brief'), /No active run/);
});

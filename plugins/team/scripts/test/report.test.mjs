// node --test plugins/team/scripts/test/report.test.mjs
// Daily Report (DEC-G-041, DEC-G-042, DEC-G-043): the machine-wide project registry, run titles, config `report`, and the
// report of one fixed local day over fake projects: real git repos in temp folders, commits with fixed dates right
// around midnight, TZ=Asia/Ho_Chi_Minh (+07:00, no DST), so a UTC date slip shows up. Also the playbook's flag names.
// Nothing here reads or writes a real repo or the real ~/.ai-agents-team (TEAM_TEST_HOME, temp dirs, no global git config).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../lib/common.mjs';
import { reportDay, projectLabel, reportConfigProblem, collectReport, renderReport } from '../lib/report.mjs';
import { codexPrompt, pointerSkill, agentsMdSnippet, geminiExtension } from '../lib/hosts.mjs';

process.env.TZ = 'Asia/Ho_Chi_Minh'; // this process too: reportDay() works in local time

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAM = path.join(SCRIPTS, 'team.mjs');
const SKILL = path.resolve(SCRIPTS, '..', 'skills', 'lead', 'SKILL.md');
const REAL_KNOWLEDGE = path.resolve(SCRIPTS, '..', '..', '..', 'knowledge');
const PKG = path.resolve(SCRIPTS, '..', '..', '..', 'package.json');
const ME = 'me@example.com';

const BASE_ENV = (() => {
  const e = { ...process.env, TZ: 'Asia/Ho_Chi_Minh', TEAM_GRAPHIFY_BIN: '/nonexistent/graphify', TEAM_SESSION: 'sess-report-test', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TEAM_PROJECT', 'TEAM_ROLE', 'TEAM_RUN', 'TEAM_WORKER', 'TEAM_HOST', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete e[k];
  return e;
})();

const TMP = [];
const mk = (tag) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `team-rep-${tag}-`))); TMP.push(d); return d; };
/** An isolated machine: its own home (registry, state) and a copy of the knowledge ledgers. */
function machine(tag) {
  const home = mk(`${tag}-home`);
  const k = path.join(home, 'knowledge');
  fs.cpSync(REAL_KNOWLEDGE, k, { recursive: true });
  return { home, env: { ...BASE_ENV, TEAM_TEST_HOME: home, TEAM_KNOWLEDGE: k } };
}
const runIn = (env, cwd, args) => spawnSync('node', [TEAM, ...args], { cwd, env, encoding: 'utf8' });
function okIn(env, cwd, args) { const r = runIn(env, cwd, args); assert.equal(r.status, 0, `${args.join(' ')}\n${r.stderr}${r.stdout}`); return r.stdout; }
function badIn(env, cwd, args, re, code = 2) {
  const r = runIn(env, cwd, args);
  assert.equal(r.status, code, `expected exit ${code}: ${args.join(' ')}\n${r.stderr}${r.stdout}`);
  assert.match(r.stderr, re);
  return r;
}
const regFile = (home) => path.join(home, '.ai-agents-team', 'projects.json');
const registry = (home) => JSON.parse(fs.readFileSync(regFile(home), 'utf8')).projects;
function setRegistry(home, roots) {
  fs.mkdirSync(path.dirname(regFile(home)), { recursive: true });
  fs.writeFileSync(regFile(home), JSON.stringify({ projects: roots.map((root) => ({ root, added: '2026-12-01T00:00:00.000Z', via: 'add' })) }));
}
const teamProject = (dir, cfg = {}) => {
  fs.mkdirSync(path.join(dir, '.team'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.team', 'config.json'), JSON.stringify(cfg));
  return dir;
};
function writeRun(root, id, st, workers = {}) {
  const dir = path.join(root, '.team', 'runs', id);
  fs.mkdirSync(path.join(dir, 'workers'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ id, task: id, ...st }, null, 2));
  for (const [k, w] of Object.entries(workers)) fs.writeFileSync(path.join(dir, 'workers', `${k}.json`), JSON.stringify({ key: k, role: 'dev', ...w }));
}
/** git in a fake repo; `date` fixes the author and committer date, `email` the identity (the repo's own user.email stays ME). */
function g(dir, args, date, email = ME) {
  const env = { ...BASE_ENV, GIT_AUTHOR_NAME: 'Me', GIT_COMMITTER_NAME: 'Me', GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email };
  if (date) { env.GIT_AUTHOR_DATE = date; env.GIT_COMMITTER_DATE = date; }
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: dir, env, encoding: 'utf8' }).trim();
}
/** One commit with its own file (so branches merge without conflicts). */
function commit(dir, date, subject, email = ME) {
  const f = `${subject.replace(/\W+/g, '-')}.txt`;
  fs.writeFileSync(path.join(dir, f), `${subject}\n`);
  g(dir, ['add', '--', f], date, email);
  g(dir, ['commit', '-q', '-m', subject], date, email);
}
/** Today's date in the report's time zone, as dd/MM/yyyy. */
const todayDmy = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
/** Split a report into its header fields and the rest; the header's time zone name is ICU's (Ho_Chi_Minh or Saigon). */
function parseReport(out, dmy, iso, projects, skipped) {
  const lines = out.trimEnd().split('\n');
  const m = /^REPORT DATA (\S+) · local day (\S+) \((\S+)\) · projects (\d+) · skipped (\d+)$/.exec(lines[0]);
  assert.ok(m, `bad header: ${lines[0]}`);
  assert.deepEqual([m[1], m[2], m[4], m[5]], [dmy, iso, String(projects), String(skipped)]);
  assert.match(m[3], /^Asia\/(Ho_Chi_Minh|Saigon)$/);
  return lines.slice(1);
}
const TEAM_REAL = fs.realpathSync(TEAM);
const skipLine = (root, why) => `SKIP ${root}: ${why} · forget it: node "${TEAM_REAL}" projects remove "${root}"`;
const DRAFT = ['DRAFT (replace each <Ln title>, keep everything else):'];

// ---------------------------------------------------------------- fixtures: project A (Flutter, git, hand-written runs)
let HOME; let ENV; let BASE; let A; let B; let C; let D; let F; let GONE_DRIVE;
const RUNB = 'team/20261218-0900-release-flow';

function buildA() {
  A = path.join(BASE, 'curtain-app'); fs.mkdirSync(A);
  fs.writeFileSync(path.join(A, 'pubspec.yaml'), 'name: curtain_on\ndependencies:\n  flutter:\n    sdk: flutter\n');
  g(A, ['init', '-q', '-b', 'main']); g(A, ['config', 'user.email', ME]);
  commit(A, '2026-12-10T10:00:00+07:00', 'initial');
  g(A, ['branch', 'feature/done']); // cut early: holds none of the 18th's main commits
  commit(A, '2026-12-17T23:50:00+07:00', 'late night work'); // 23:50 on the 17th: not the 18th
  commit(A, '2026-12-18T00:10:00+07:00', 'early bird fix'); // 00:10 on the 18th (the 17th in UTC)
  const cut = g(A, ['rev-parse', 'HEAD']);
  g(A, ['branch', RUNB]); // the run's branch is cut here: it holds the two commits above
  commit(A, '2026-12-18T09:00:00+07:00', 'other author commit', 'other@example.com');
  commit(A, '2026-12-18T10:00:00+07:00', 'Add login (#12)'); // squash-merged PR #12 of a run
  commit(A, '2026-12-18T10:30:00+07:00', 'Ship the release flow'); // the ship message of a run
  commit(A, '2026-12-18T11:00:00+07:00', 'tidy readme');
  g(A, ['checkout', '-q', '-b', 'feature/cart']); // cut after 'tidy readme', never merged
  commit(A, '2026-12-18T13:00:00+07:00', 'add coupon field');
  commit(A, '2026-12-18T14:00:00+07:00', 'fix cart rounding');
  g(A, ['checkout', '-q', 'feature/done']);
  commit(A, '2026-12-18T15:00:00+07:00', 'add search box');
  commit(A, '2026-12-18T15:30:00+07:00', 'add search filters');
  g(A, ['checkout', '-q', 'main']);
  g(A, ['merge', '-q', '--no-ff', '-m', 'Merge feature/done', 'feature/done'], '2026-12-18T16:00:00+07:00');
  commit(A, '2026-12-18T17:00:00+07:00', 'base work after cut');
  g(A, ['checkout', '-q', RUNB]);
  commit(A, '2026-12-18T12:00:00+07:00', 'run commit one');
  commit(A, '2026-12-18T12:30:00+07:00', 'run commit two');
  g(A, ['merge', '-q', '--no-edit', 'main'], '2026-12-18T18:00:00+07:00'); // what `ship` does: the base comes into the run's branch
  g(A, ['checkout', '-q', 'main']);
  commit(A, '2026-12-19T00:10:00+07:00', 'after midnight'); // 00:10 on the 19th (the 18th in UTC)

  okIn(ENV, A, ['init']);
  okIn(ENV, A, ['config', '--set', 'report.name="CurtainOn"']);
  const wt = { branch: RUNB, base: 'main', base_sha: cut, path: path.join(A, '.team', 'worktrees', 'gone') };
  writeRun(A, '20261218-0900-release-flow', {
    task: 'Release the new version', title: 'Release new version', created: '2026-12-18T02:00:00Z', ended: '2026-12-18T05:00:00Z', result: 'done',
    worktree: wt, ship: { state: 'done', at: '2026-12-18T04:00:00Z', message: 'Ship the release flow\n\nbody' }, pr: { url: 'https://github.com/acme/curtain/pull/12', at: '2026-12-18T04:05:00Z' },
  });
  writeRun(A, '20261218-0030-cart-rounding', { task: 'Fix cart total\nrounding bug', created: '2026-12-17T17:30:00Z', ended: null, worktree: null }); // 00:30 on the 18th local
  writeRun(A, '20261218-1000-dropped', { task: 'Dropped idea', created: '2026-12-18T03:00:00Z', ended: '2026-12-18T03:10:00Z', result: 'cancelled' });
  writeRun(A, '20261215-1000-long-task', { task: 'Long running task', created: '2026-12-15T03:00:00Z', ended: null, phases: { build: { status: 'running', at: '2026-12-18T04:00:00Z' } } });
  writeRun(A, '20261215-1100-idle-task', { task: 'Idle task', created: '2026-12-15T04:00:00Z', ended: null, phases: { build: { status: 'ok', at: '2026-12-15T05:00:00Z' } } });
  writeRun(A, '20261218-1130-dark-mode', {
    task: 'Add a dark mode', title: 'Add dark mode', created: '2026-12-18T04:30:00Z', ended: '2026-12-19T03:00:00Z', result: 'done',
    worktree: { branch: 'team/20261218-1130-dark-mode', base: 'main', base_sha: cut }, ship: { state: 'done', at: '2026-12-19T02:50:00Z' }, pr: { url: 'https://github.com/acme/curtain/pull/13', at: '2026-12-19T02:55:00Z' },
  });
  writeRun(A, '20261218-1030-no-pr-yet', { task: 'Open the PR later', created: '2026-12-18T03:30:00Z', ended: '2026-12-18T06:00:00Z', result: 'done', worktree: { branch: 'team/20261218-1030-no-pr-yet' }, ship: { state: 'verify', at: '2026-12-18T05:50:00Z' } });
  writeRun(A, '20261218-1400-old-style', { task: 'Old style run', created: '2026-12-18T07:00:00Z', ended: '2026-12-18T07:30:00Z', result: 'done' }); // pre-0.8: no worktree key
  writeRun(A, '20261218-1520-nothing-to-ship', { task: 'Nothing to ship', created: '2026-12-18T08:20:00Z', ended: '2026-12-18T08:40:00Z', result: 'done', worktree: { branch: 'team/20261218-1520-nothing-to-ship' }, ship: { state: 'nothing', at: '2026-12-18T08:35:00Z' } });
  writeRun(A, '20261219-0005-weekly-digest', { task: 'Prepare weekly digest', created: '2026-12-18T17:05:00Z', ended: null, worktree: null }); // 00:05 on the 19th local, still the 18th in UTC
}

before(() => {
  ({ home: HOME, env: ENV } = machine('main'));
  BASE = mk('proj');
  buildA();
  B = path.join(BASE, 'shop'); fs.mkdirSync(B); // web project, no git
  fs.writeFileSync(path.join(B, 'package.json'), JSON.stringify({ dependencies: { react: '^18.0.0' } }));
  okIn(ENV, B, ['init']);
  writeRun(B, '20261218-1600-shop-checkout', { task: 'Add checkout page\nwith coupons', created: '2026-12-18T09:00:00Z', ended: null, worktree: null });
  C = teamProject(path.join(BASE, 'gone-app')); okIn(ENV, C, ['projects', 'add']); // registered, then deleted
  fs.rmSync(C, { recursive: true, force: true });
  GONE_DRIVE = `/Volumes/team-qa-no-such-drive-${process.pid}/proj`;

  // D: a remote. feature/x was fast-forwarded into origin/main, feature/z merged into it with --no-ff (neither is in the local
  // main yet), feature/wip was cut from origin/main, feature/y is open.
  const remote = path.join(BASE, 'rem-origin.git'); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { env: BASE_ENV });
  D = path.join(BASE, 'rem-app'); fs.mkdirSync(D);
  g(D, ['init', '-q', '-b', 'main']); g(D, ['config', 'user.email', ME]);
  commit(D, '2026-12-10T10:00:00+07:00', 'initial');
  g(D, ['remote', 'add', 'origin', remote]); g(D, ['push', '-q', '-u', 'origin', 'main']); g(D, ['remote', 'set-head', 'origin', 'main']);
  g(D, ['checkout', '-q', '-b', 'feature/x']); commit(D, '2026-12-18T10:00:00+07:00', 'x work');
  g(D, ['push', '-q', 'origin', 'feature/x']); g(D, ['push', '-q', 'origin', 'feature/x:main']); // a fast-forward
  g(D, ['checkout', '-q', '-b', 'feature/z', 'main']); commit(D, '2026-12-18T09:00:00+07:00', 'z work'); g(D, ['push', '-q', 'origin', 'feature/z']);
  const other = path.join(BASE, 'rem-other'); g(BASE, ['clone', '-q', remote, other]); g(other, ['config', 'user.email', ME]);
  commit(other, '2026-12-18T12:00:00+07:00', 'remote only fix');
  g(other, ['merge', '-q', '--no-ff', '-m', 'Merge feature/z', 'origin/feature/z'], '2026-12-18T12:30:00+07:00'); // a real merge commit on origin/main
  g(other, ['push', '-q', 'origin', 'main']);
  g(D, ['fetch', '-q', 'origin']);
  g(D, ['branch', 'feature/wip', 'origin/main']); g(D, ['checkout', '-q', 'feature/wip']); commit(D, '2026-12-18T13:00:00+07:00', 'wip thing');
  g(D, ['checkout', '-q', 'main']); g(D, ['checkout', '-q', '-b', 'feature/y']); commit(D, '2026-12-18T11:00:00+07:00', 'y work', 'ME@EXAMPLE.COM');
  g(D, ['checkout', '-q', 'main']);
  okIn(ENV, D, ['init']);

  // F: a git repo whose user.email is not set (no global git config either)
  F = path.join(BASE, 'no-email-app'); fs.mkdirSync(F);
  g(F, ['init', '-q', '-b', 'main']);
  commit(F, '2026-12-18T09:00:00+07:00', 'a commit nobody can attribute');
  okIn(ENV, F, ['init']);
  writeRun(F, '20261218-1200-no-email-run', { task: 'Check email note', created: '2026-12-18T05:00:00Z', ended: null, worktree: null });
});
after(() => { for (const d of TMP) fs.rmSync(d, { recursive: true, force: true }); });

// ---------------------------------------------------------------- unit: reportDay
test('reportDay: local day, dd/MM = the latest such day not after today', () => {
  assert.equal(new Date(2026, 11, 18).getTimezoneOffset(), -420, 'TZ=Asia/Ho_Chi_Minh must apply to this process');
  assert.equal(reportDay('18/12', new Date(2027, 0, 2)).iso, '2026-12-18');
  assert.equal(reportDay('18/12', new Date(2026, 11, 18, 23, 59)).iso, '2026-12-18'); // today counts
  assert.equal(reportDay('18/12', new Date(2026, 11, 17, 9)).iso, '2025-12-18'); // tomorrow → last year
  assert.equal(reportDay('29/02', new Date(2027, 2, 5)).iso, '2024-02-29'); // looks back to a leap year
  assert.equal(reportDay('1/2', new Date(2026, 11, 21)).dmy, '01/02/2026');
  const d = reportDay('18/12/2026');
  assert.deepEqual([d.dm, d.dmy, d.iso], ['18/12', '18/12/2026', '2026-12-18']);
  assert.equal(d.start.toISOString(), '2026-12-17T17:00:00.000Z'); // 00:00 local, not 00:00 UTC
  assert.equal(d.end.toISOString(), '2026-12-18T17:00:00.000Z');
  assert.equal(reportDay('01/01/2030').iso, '2030-01-01'); // a full date may be in the future
  const now = new Date(); const t = reportDay();
  assert.equal(t.start.getTime(), new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime());
  assert.equal(reportDay(null).iso, t.iso);
});
test('reportDay: a wrong or non-existent date throws', () => {
  for (const bad of ['31/02', '31/02/2026', '29/02/2026', '30/02', '32/12', '00/12', '18/13', '2026-12-18', '18-12', '18/12/26', 'abc', '', true, 5]) {
    assert.throws(() => reportDay(bad), Error, `reportDay(${JSON.stringify(bad)})`);
  }
  assert.throws(() => reportDay('31/02'), /no such day/);
});

// ---------------------------------------------------------------- unit: labels and config
test('projectLabel: config wins, else the stack (App / Web / Tool), name = folder', () => {
  const proj = (name, files = {}) => {
    const d = path.join(BASE, `lbl-${name}`); fs.mkdirSync(d, { recursive: true });
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
    return d;
  };
  const pkg = (...deps) => ({ 'package.json': JSON.stringify({ dependencies: Object.fromEntries(deps.map((x) => [x, '1'])) }) });
  const label = (d, cfg = {}) => projectLabel(d, cfg);
  const flutter = proj('flutter', { 'pubspec.yaml': 'name: x\ndependencies:\n  flutter:\n    sdk: flutter\n' });
  assert.deepEqual(label(flutter), { category: 'App', name: 'lbl-flutter' });
  for (const fw of ['react-native', 'expo', '@capacitor/core', 'electron']) assert.equal(label(proj(`app-${fw.replace(/\W/g, '')}`, pkg(fw))).category, 'App', fw);
  for (const fw of ['next', 'nuxt', '@sveltejs/kit', 'react', 'vue', 'svelte', '@angular/core', 'vite', 'express', '@nestjs/core']) assert.equal(label(proj(`web-${fw.replace(/\W/g, '')}`, pkg(fw))).category, 'Web', fw);
  assert.equal(label(proj('react-native-wins', pkg('react', 'react-native'))).category, 'App'); // App before Web
  assert.equal(label(proj('plain-js', pkg('lodash'))).category, 'Tool');
  assert.equal(label(proj('py', { 'requirements.txt': 'x' })).category, 'Tool');
  assert.equal(label(proj('rust', { 'Cargo.toml': '[package]' })).category, 'Tool');
  assert.equal(label(proj('empty')).category, 'Tool');
  assert.equal(label(proj('gradle', { 'settings.gradle': '' })).category, 'App');
  assert.equal(label(proj('gradlekts', { 'settings.gradle.kts': '' })).category, 'App');
  assert.equal(label(proj('xcode', { 'Foo.xcodeproj/project.pbxproj': '' })).category, 'App');
  assert.equal(label(proj('xcw', { 'Foo.xcworkspace/contents.xcworkspacedata': '' })).category, 'App');
  const react = proj('cfg-stack-js', pkg('react'));
  assert.equal(label(react, { stack: { name: 'js', dir: '' } }).category, 'Web'); // config "stack": "js" has no frameworks: detected
  assert.equal(label(react, { stack: { name: 'js', frameworks: ['next'] } }).category, 'Web');
  assert.equal(label(react, { stack: { name: 'python', dir: '' } }).category, 'Tool'); // the config's stack wins over the files
  assert.deepEqual(label(react, { report: { category: ' Mobile ', name: ' Shop ' } }), { category: 'Mobile', name: 'Shop' });
  assert.deepEqual(label(react, { report: { category: '', name: 'Shop' } }), { category: 'Web', name: 'Shop' });
  assert.deepEqual(label(react, { report: { category: 'Tool', name: '' } }), { category: 'Tool', name: 'lbl-cfg-stack-js' });
});
test('reportConfigProblem: strings, one line, at most 40 characters', () => {
  for (const good of [undefined, null, {}, { category: '', name: '' }, { category: 'App', name: 'CurtainOn' }, { name: 'x'.repeat(40) }]) assert.equal(reportConfigProblem(good), null, JSON.stringify(good));
  assert.match(reportConfigProblem('App'), /must be an object/);
  assert.match(reportConfigProblem([]), /must be an object/);
  assert.match(reportConfigProblem({ name: 5 }), /report\.name must be a string/);
  assert.match(reportConfigProblem({ category: 5 }), /report\.category must be a string/);
  assert.match(reportConfigProblem({ name: 'x'.repeat(41) }), /report\.name must be 40 characters at most/);
  assert.match(reportConfigProblem({ category: 'a\nb' }), /report\.category must be one line/);
});

// ---------------------------------------------------------------- unit: renderReport on a hand-written result
test('renderReport prints the documented lines for a hand-written result', () => {
  const day = reportDay('18/12/2026');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const longTask = `${'a'.repeat(250)}\n${'b'.repeat(250)}`;
  const result = {
    projects: 4,
    items: [
      { kind: 'run', category: 'App', name: 'CurtainOn', root: '/x/a', status: 'Done', title: 'Release new version', start: 1, run: '20261218-0900-x', task: 't', pr: 'https://github.com/o/r/pull/9' },
      { kind: 'branch', category: 'Web', name: 'shop', root: '/x/b', status: 'Inprogress', title: null, start: 2, branch: 'feature/cart', base: 'main', merged: false, commits: ['fix cart total', 'add coupon field'] },
      { kind: 'branch', category: 'Web', name: 'shop', root: '/x/b', status: 'Done', title: null, start: 3, branch: 'feature/done', base: 'main', merged: true, commits: Array.from({ length: 10 }, (_, i) => `c${i}`) },
      { kind: 'branch', category: 'Web', name: 'shop', root: '/x/b', status: 'Done', title: null, start: 4, branch: 'main', base: 'main', merged: true, commits: ['one'] },
      { kind: 'run', category: 'Tool', name: 'tool', root: '/x/d', status: 'Inprogress', title: null, start: 5, run: 'r-2', task: longTask, pr: null },
    ],
    skipped: [{ root: '/x/c', why: 'folder not found' }],
    notes: [{ root: '/x/b', note: 'not a git repository: only /team:lead runs are listed' }],
  };
  const out = renderReport(result, day, { teamBin: '/opt/team.mjs' }).split('\n');
  assert.deepEqual(out.slice(0, 13), [
    `REPORT DATA 18/12/2026 · local day 2026-12-18 (${tz}) · projects 4 · skipped 1`,
    'SKIP /x/c: folder not found · forget it: node "/opt/team.mjs" projects remove "/x/c"',
    'NOTE /x/b: not a git repository: only /team:lead runs are listed',
    'L1 (App) [CurtainOn] Done · run 20261218-0900-x · PR https://github.com/o/r/pull/9',
    '   title: Release new version',
    'L2 (Web) [shop] Inprogress · branch feature/cart · 2 commit(s) · not merged into main',
    '   title: -',
    '   commits: fix cart total | add coupon field',
    'L3 (Web) [shop] Done · branch feature/done · 10 commit(s) · merged into main',
    '   title: -',
    '   commits: c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7', // at most 8 subjects
    'L4 (Web) [shop] Done · branch main · 1 commit(s) · base branch',
    '   title: -',
  ]);
  assert.equal(out[13], '   commits: one');
  assert.equal(out[14], 'L5 (Tool) [tool] Inprogress · run r-2');
  assert.equal(out[15], '   title: -');
  assert.equal(out[16], `   task: ${'a'.repeat(250)} ${'b'.repeat(48)}…`); // newline → space, 300 characters at most (the last one is the ellipsis)
  assert.equal(out[16].length, '   task: '.length + 300);
  assert.deepEqual(out.slice(17), [
    ...DRAFT, 'Daily Report 18/12:',
    '- (App) [CurtainOn] Release new version (Due date 18/12, Done)',
    '- (Web) [shop] <L2 title> (Due date 18/12, Inprogress)',
    '- (Web) [shop] <L3 title> (Due date 18/12, Done)',
    '- (Web) [shop] <L4 title> (Due date 18/12, Done)',
    '- (Tool) [tool] <L5 title> (Due date 18/12, Inprogress)',
  ]);
});
test('renderReport: NO PROJECTS and NO ITEMS', () => {
  const day = reportDay('18/12/2026');
  assert.equal(renderReport({ projects: 0, items: [], skipped: [], notes: [] }, day, { teamBin: '/b/team.mjs' }),
    'NO PROJECTS: none registered on this machine. Register: node "/b/team.mjs" projects scan <folder…>');
  const out = renderReport({ projects: 2, items: [], skipped: [], notes: [] }, day, { teamBin: '/b/team.mjs' }).split('\n');
  assert.deepEqual(out.slice(1), [...DRAFT, 'Daily Report 18/12:', 'NO ITEMS: no /team:lead run and no commit of yours on 18/12/2026 in the 2 registered project(s)']);
});

// ---------------------------------------------------------------- unit: collectReport with a stub git
const noGit = () => ({ ok: false, out: '', err: 'fatal: not a git repository (or any of the parent directories): .git' });
test('collectReport: a run is listed when any of its activity marks is inside the local day', () => {
  const P = teamProject(path.join(BASE, 'marks'));
  const IN = '2026-12-18T05:00:00Z';
  const mk1 = (id, patch, workers) => writeRun(P, id, { created: '2026-12-01T03:00:00Z', ended: null, ...patch }, workers);
  const inside = {
    'in-ended': { ended: IN, result: 'done' }, 'in-next': { next_at: IN }, 'in-approved': { plan_approved_at: IN }, 'in-worktree': { worktree: { created: IN, branch: 'team/x' } },
    'in-ship': { ship: { at: IN } }, 'in-pr': { pr: { at: IN, url: 'https://github.com/o/r/pull/1' } }, 'in-phase': { phases: { plan: { status: 'ok', at: IN } } },
    'in-created': { created: IN },
    'in-edge-start': { next_at: '2026-12-17T17:00:00Z' }, // 00:00:00 local: inside
  };
  for (const [id, patch] of Object.entries(inside)) mk1(id, patch);
  mk1('in-w-started', {}, { 'dev-S1': { started: IN } }); mk1('in-w-ended', {}, { 'dev-S1': { started: '2026-12-01T03:00:00Z', ended: IN } }); mk1('in-w-resumed', {}, { 'dev-S1': { resumed: IN } });
  const outside = { 'out-before': { next_at: '2026-12-17T16:59:59Z' }, 'out-after': { next_at: '2026-12-18T17:10:00Z' }, 'out-edge-end': { next_at: '2026-12-18T17:00:00Z' }, 'out-nothing': {} };
  for (const [id, patch] of Object.entries(outside)) mk1(id, patch);
  const r = collectReport([P], reportDay('18/12/2026'), { git: noGit });
  assert.deepEqual(r.items.map((i) => i.run).sort(), [...Object.keys(inside), 'in-w-started', 'in-w-ended', 'in-w-resumed'].sort());
  assert.ok(r.items.every((i) => i.kind === 'run' && i.status === 'Inprogress' || i.run === 'in-ended'));
  assert.equal(r.items.find((i) => i.run === 'in-ended').status, 'Done'); // ended in the day, no worktree → nothing to ship
  assert.equal(r.items.find((i) => i.run === 'in-edge-start').start, Date.parse('2026-12-17T17:00:00Z'));
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.notes, [{ root: P, note: 'not a git repository: only /team:lead runs are listed' }]);
  // the next local day gets exactly the runs whose marks fall after local midnight
  const next = collectReport([P], reportDay('19/12/2026'), { git: noGit });
  assert.deepEqual(next.items.map((i) => i.run).sort(), ['out-after', 'out-edge-end']);
});
test('collectReport: a missing or broken project is a SKIP or a NOTE, never an exception; order = name (any case), then start', () => {
  const gone = path.join(BASE, 'nope-never-created');
  const noTeam = path.join(BASE, 'no-team-any-more'); fs.mkdirSync(noTeam, { recursive: true });
  const day = reportDay('18/12/2026');
  const r0 = collectReport([gone, GONE_DRIVE, noTeam], day, { git: noGit });
  assert.deepEqual(r0.skipped, [
    { root: gone, why: 'folder not found' },
    { root: GONE_DRIVE, why: `drive not mounted? (${GONE_DRIVE.split('/').slice(0, 3).join('/')} not found)` },
    { root: noTeam, why: 'no .team/ folder any more' },
  ]);
  assert.deepEqual(r0.items, []);
  const zeta = teamProject(path.join(BASE, 'z-proj'), { report: { name: 'Zeta' } });
  const alpha = teamProject(path.join(BASE, 'a-proj'), { report: { name: 'alpha' } });
  writeRun(zeta, 'z1', { created: '2026-12-18T02:00:00Z' }); writeRun(alpha, 'a2', { created: '2026-12-18T05:00:00Z' }); writeRun(alpha, 'a1', { created: '2026-12-18T03:00:00Z' });
  assert.deepEqual(collectReport([zeta, alpha], day, { git: noGit }).items.map((i) => `${i.name}/${i.run}`), ['alpha/a1', 'alpha/a2', 'Zeta/z1']);
  // git trouble in one project: a note, the project's runs stay, the others are unaffected
  const calls = [];
  const sick = (args, cwd) => {
    calls.push([args, cwd]);
    if (cwd === zeta) throw new Error('boom: git exploded\nsecond line');
    if (args[0] === 'rev-parse') return { ok: true, out: 'true', err: '' };
    if (args[0] === 'config') return { ok: true, out: ME, err: '' };
    return { ok: false, out: '', err: 'fatal: bad object HEAD\nmore' };
  };
  const r = collectReport([zeta, alpha], day, { git: sick });
  assert.deepEqual(r.notes, [{ root: zeta, note: 'git error: boom: git exploded' }, { root: alpha, note: 'git error: fatal: bad object HEAD' }]);
  assert.equal(r.items.length, 3);
  assert.ok(calls.every(([, cwd]) => cwd === zeta || cwd === alpha), 'every git call runs in the project folder');
  const noMail = (args) => (args[0] === 'rev-parse' ? { ok: true, out: 'true', err: '' } : { ok: false, out: '', err: '' });
  assert.match(collectReport([alpha], day, { git: noMail }).notes[0].note, /^git user\.email is not set: commits outside \/team:lead runs are left out/);
  assert.throws(() => collectReport([alpha], day), /needs \{ git \}/);
  assert.equal(collectReport([], day, { git: noGit }).projects, 0);
});
test('collectReport reads git through the runner only: read-only commands, cwd = project, local-time --since', () => {
  const calls = [];
  const rec = (args, cwd) => {
    calls.push({ args, cwd });
    const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
    return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
  };
  const r = collectReport([A], reportDay('18/12/2026'), { git: rec });
  assert.ok(calls.length > 5);
  assert.ok(calls.every((c) => c.cwd === A));
  assert.deepEqual([...new Set(calls.map((c) => c.args[0]))].sort(), ['config', 'for-each-ref', 'log', 'merge-base', 'rev-parse']);
  const logs = calls.filter((c) => c.args[0] === 'log');
  assert.ok(logs.length >= 4);
  assert.ok(logs.some((c) => c.args.includes('--first-parent')), 'the run-ownership log is first-parent');
  for (const c of logs.filter((x) => !x.args.includes('--first-parent'))) assert.ok(c.args.includes('--since=2026-12-18T00:00:00+07:00'), `--since carries the local offset, not Z: ${c.args.join(' ')}`);
  const branchLog = logs.find((c) => c.args.includes('--no-merges') && c.args.includes('refs/heads/main'));
  assert.deepEqual(branchLog.args.slice(-2), ['--', '.']);
  assert.ok(branchLog.args.includes('--format=%H%x1f%ae%x1f%aI%x1f%s'));
  assert.equal(r.items.filter((i) => i.kind === 'branch').length, 3);
});

// ---------------------------------------------------------------- the report of a fixed day over the fake projects
test('report --date 18/12/2026: whole DRAFT over runs and commits (local day, branch grouping, merged/unmerged)', () => {
  setRegistry(HOME, [A, B, C]);
  const lines = parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 3, 1);
  assert.deepEqual(lines, [
    skipLine(C, 'folder not found'),
    `NOTE ${B}: not a git repository: only /team:lead runs are listed`,
    // 00:10 on the 18th = 17th in UTC: in. 'late night work' (23:50 on the 17th), the other author, `(#12)`, the ship message,
    // the run's own commits and 'after midnight' (00:10 on the 19th) are not here; 'tidy readme' / 'early bird fix' were also
    // reachable from the unmerged feature/cart, 'base work after cut' from the run's branch: all of them belong to main.
    'L1 (App) [CurtainOn] Done · branch main · 3 commit(s) · base branch',
    '   title: -',
    '   commits: base work after cut | tidy readme | early bird fix',
    'L2 (App) [CurtainOn] Inprogress · run 20261218-0030-cart-rounding', // created 17T17:30Z = 00:30 local on the 18th
    '   title: -',
    '   task: Fix cart total rounding bug',
    'L3 (App) [CurtainOn] Done · run 20261218-0900-release-flow · PR https://github.com/acme/curtain/pull/12',
    '   title: Release new version',
    'L4 (App) [CurtainOn] Inprogress · run 20261218-1030-no-pr-yet', // done, has a worktree, no PR
    '   title: -',
    '   task: Open the PR later',
    'L5 (App) [CurtainOn] Inprogress · run 20261215-1000-long-task', // open since the 15th, a phase on the 18th
    '   title: -',
    '   task: Long running task',
    'L6 (App) [CurtainOn] Inprogress · run 20261218-1130-dark-mode · PR https://github.com/acme/curtain/pull/13', // ended on the 19th: still open at the end of the 18th (the PR is shown as it is today)
    '   title: Add dark mode',
    'L7 (App) [CurtainOn] Inprogress · branch feature/cart · 2 commit(s) · not merged into main',
    '   title: -',
    '   commits: fix cart rounding | add coupon field',
    'L8 (App) [CurtainOn] Done · run 20261218-1400-old-style', // pre-0.8 run: no worktree key
    '   title: -',
    '   task: Old style run',
    'L9 (App) [CurtainOn] Done · branch feature/done · 2 commit(s) · merged into main',
    '   title: -',
    '   commits: add search filters | add search box',
    'L10 (App) [CurtainOn] Done · run 20261218-1520-nothing-to-ship', // ship.state nothing
    '   title: -',
    '   task: Nothing to ship',
    'L11 (Web) [shop] Inprogress · run 20261218-1600-shop-checkout',
    '   title: -',
    '   task: Add checkout page with coupons',
    ...DRAFT, 'Daily Report 18/12:',
    '- (App) [CurtainOn] <L1 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L2 title> (Due date 18/12, Inprogress)',
    '- (App) [CurtainOn] Release new version (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L4 title> (Due date 18/12, Inprogress)',
    '- (App) [CurtainOn] <L5 title> (Due date 18/12, Inprogress)',
    '- (App) [CurtainOn] Add dark mode (Due date 18/12, Inprogress)',
    '- (App) [CurtainOn] <L7 title> (Due date 18/12, Inprogress)',
    '- (App) [CurtainOn] <L8 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L9 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L10 title> (Due date 18/12, Done)',
    '- (Web) [shop] <L11 title> (Due date 18/12, Inprogress)',
  ]);
});
test('report --date 19/12/2026: the same projects one local day later', () => {
  setRegistry(HOME, [A, B, C]);
  const lines = parseReport(okIn(ENV, BASE, ['report', '--date', '19/12/2026']), '19/12/2026', '2026-12-19', 3, 1);
  assert.deepEqual(lines, [
    skipLine(C, 'folder not found'),
    `NOTE ${B}: not a git repository: only /team:lead runs are listed`,
    'L1 (App) [CurtainOn] Inprogress · run 20261219-0005-weekly-digest', // 17:05Z on the 18th = 00:05 local on the 19th
    '   title: -',
    '   task: Prepare weekly digest',
    'L2 (App) [CurtainOn] Done · branch main · 1 commit(s) · base branch', // 00:10 local on the 19th = 17:10Z on the 18th
    '   title: -',
    '   commits: after midnight',
    'L3 (App) [CurtainOn] Done · run 20261218-1130-dark-mode · PR https://github.com/acme/curtain/pull/13', // ended on the 19th, PR open
    '   title: Add dark mode',
    ...DRAFT, 'Daily Report 19/12:',
    '- (App) [CurtainOn] <L1 title> (Due date 19/12, Inprogress)',
    '- (App) [CurtainOn] <L2 title> (Due date 19/12, Done)',
    '- (App) [CurtainOn] Add dark mode (Due date 19/12, Done)',
  ]);
});
test('report --date 17/12/2026: 23:50 local on the 17th belongs to the 17th, a cancelled or idle run to none', () => {
  setRegistry(HOME, [A]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '17/12/2026']), '17/12/2026', '2026-12-17', 1, 0), [
    'L1 (App) [CurtainOn] Done · branch main · 1 commit(s) · base branch', '   title: -', '   commits: late night work',
    ...DRAFT, 'Daily Report 17/12:', '- (App) [CurtainOn] <L1 title> (Due date 17/12, Done)',
  ]);
  // the cancelled run is left out on every day, the idle one on the days it did nothing
  for (const day of ['15/12/2026', '16/12/2026', '18/12/2026', '19/12/2026']) assert.doesNotMatch(okIn(ENV, BASE, ['report', '--date', day]), /1000-dropped/);
  assert.doesNotMatch(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), /idle-task/);
  assert.match(okIn(ENV, BASE, ['report', '--date', '15/12/2026']), /idle-task/);
});
test('report on a repo with a remote: base from origin/HEAD; a fast-forwarded branch belongs to the base, a --no-ff merged one keeps its line; e-mail in any case', () => {
  setRegistry(HOME, [D]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    // merged on origin/main by a merge commit (the local main is behind): its commit came into the base through the merge
    'L1 (Tool) [rem-app] Done · branch feature/z · 1 commit(s) · merged into main',
    '   title: -', '   commits: z work',
    // 'x work' was fast-forwarded into origin/main (RV-4): it sits on the base's first-parent line, so it is the base's own, not feature/x's;
    // 'remote only fix' is there too, and is also on the unmerged feature/wip
    'L2 (Tool) [rem-app] Done · branch main · 2 commit(s) · base branch',
    '   title: -', '   commits: remote only fix | x work',
    'L3 (Tool) [rem-app] Inprogress · branch feature/y · 1 commit(s) · not merged into main', // author ME@EXAMPLE.COM counts
    '   title: -', '   commits: y work',
    'L4 (Tool) [rem-app] Inprogress · branch feature/wip · 1 commit(s) · not merged into main',
    '   title: -', '   commits: wip thing',
    ...DRAFT, 'Daily Report 18/12:',
    '- (Tool) [rem-app] <L1 title> (Due date 18/12, Done)', '- (Tool) [rem-app] <L2 title> (Due date 18/12, Done)',
    '- (Tool) [rem-app] <L3 title> (Due date 18/12, Inprogress)', '- (Tool) [rem-app] <L4 title> (Due date 18/12, Inprogress)',
  ]);
});
test('report: no git user.email → a NOTE, the commits are left out, the runs stay', () => {
  setRegistry(HOME, [F]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    `NOTE ${F}: git user.email is not set: commits outside /team:lead runs are left out (git config user.email <your email>)`,
    'L1 (Tool) [no-email-app] Inprogress · run 20261218-1200-no-email-run', '   title: -', '   task: Check email note',
    ...DRAFT, 'Daily Report 18/12:', '- (Tool) [no-email-app] <L1 title> (Due date 18/12, Inprogress)',
  ]);
});
test('report: a registered drive that is not mounted says so; no item → NO ITEMS; empty registry → NO PROJECTS', () => {
  setRegistry(HOME, [GONE_DRIVE]);
  const vol = GONE_DRIVE.split('/').slice(0, 3).join('/');
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 1), [
    skipLine(GONE_DRIVE, `drive not mounted? (${vol} not found)`), ...DRAFT, 'Daily Report 18/12:',
    'NO ITEMS: no /team:lead run and no commit of yours on 18/12/2026 in the 1 registered project(s)',
  ]);
  setRegistry(HOME, [A]);
  assert.match(okIn(ENV, BASE, ['report', '--date', '01/11/2026']), /NO ITEMS: no \/team:lead run and no commit of yours on 01\/11\/2026 in the 1 registered project\(s\)/);
  const empty = machine('empty');
  assert.equal(okIn(empty.env, BASE, ['report']).trim(), `NO PROJECTS: none registered on this machine. Register: node "${TEAM_REAL}" projects scan <folder…>`);
  assert.equal(okIn(empty.env, BASE, ['report', '--date', '18/12/2026']).trim().split('\n').length, 1);
});
test('report --date: a wrong value is a usage error (exit 2), a project folder is not needed', () => {
  const m = machine('date');
  for (const bad of ['31/02', '31/02/2026', '2026-12-18', 'yesterday', '18/12/26']) badIn(m.env, BASE, ['report', '--date', bad], /--date/);
  badIn(m.env, BASE, ['report', '--date'], /--date/);
  assert.match(runIn(m.env, BASE, ['report', '--date', '31/02']).stderr, /no such day/);
  assert.equal(runIn(m.env, BASE, ['report', '--date', '18/12/2026']).status, 0);
});

// ---------------------------------------------------------------- review round 1 (RV-1..RV-4): resumed runs, branch activity, base commits
const statusFile = (root, id) => path.join(root, '.team', 'runs', id, 'status.json');
const readStatus = (root, id) => JSON.parse(fs.readFileSync(statusFile(root, id), 'utf8'));
const patchStatus = (root, id, fn) => { const st = readStatus(root, id); fn(st); fs.writeFileSync(statusFile(root, id), JSON.stringify(st, null, 2)); };
const onlyRun = (root) => fs.readdirSync(path.join(root, '.team', 'runs')).filter((r) => fs.existsSync(statusFile(root, r))).sort().pop();
function newRepo(dir) { fs.mkdirSync(dir, { recursive: true }); g(dir, ['init', '-q', '-b', 'main']); g(dir, ['config', 'user.email', ME]); return dir; }

test('RV-1: a cancelled run is left out only while it is closed; cancel → resume → report shows it Inprogress (real CLI flow)', () => {
  const m = machine('rv1');
  const P = path.join(mk('rv1p'), 'resumed-app'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{}');
  okIn(m.env, P, ['init']);
  const t0 = todayDmy();
  okIn(m.env, P, ['start', 'try the new idea', '--title', 'Try new idea', '--no-worktree']);
  const id = onlyRun(P);
  okIn(m.env, P, ['end', '--status', 'cancelled']);
  assert.deepEqual([readStatus(P, id).result, typeof readStatus(P, id).ended], ['cancelled', 'string']);
  let o = okIn(m.env, m.home, ['report']);
  if (/^REPORT DATA (\S+) /.exec(o)?.[1] !== t0) return; // crossed local midnight while running
  assert.doesNotMatch(o, /Try new idea|\nL1 /); // closed and cancelled: not a task of the day
  assert.match(o, /NO ITEMS/);
  okIn(m.env, P, ['resume', id]);
  assert.deepEqual([readStatus(P, id).result, readStatus(P, id).ended], ['cancelled', null], 'resume clears `ended` but keeps `result`: the premise of RV-1');
  o = okIn(m.env, m.home, ['report']);
  if (/^REPORT DATA (\S+) /.exec(o)?.[1] !== t0) return;
  const dm = t0.slice(0, 5);
  assert.deepEqual(o.trimEnd().split('\n').slice(1), [
    `NOTE ${P}: not a git repository: only /team:lead runs are listed`,
    `L1 (Tool) [resumed-app] Inprogress · run ${id}`, '   title: Try new idea',
    ...DRAFT, `Daily Report ${dm}:`, `- (Tool) [resumed-app] Try new idea (Due date ${dm}, Inprogress)`,
  ]);
  // it ends again, this time done: Done
  okIn(m.env, P, ['end']);
  o = okIn(m.env, m.home, ['report', '--date', t0]);
  assert.match(o, new RegExp(`L1 \\(Tool\\) \\[resumed-app\\] Done · run ${id}\\n {3}title: Try new idea`));
});
test('RV-1: hand-written states: cancelled with `ended` = gone on every day, cancelled without `ended` (resumed) = Inprogress', () => {
  const P = teamProject(path.join(BASE, 'rv1-unit'));
  const IN = '2026-12-18T05:00:00Z';
  writeRun(P, 'resumed', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: null, phases: { build: { status: 'running', at: IN } } });
  writeRun(P, 'resumed-idle', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: null }); // no activity that day: not listed, like any idle run
  writeRun(P, 'closed', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: IN, phases: { build: { status: 'ok', at: IN } } });
  const r = collectReport([P], reportDay('18/12/2026'), { git: noGit });
  assert.deepEqual(r.items.map((i) => [i.run, i.status]), [['resumed', 'Inprogress']]);
});

test('RV-2: a run whose only activity that day is the user\'s own commit on its branch still gets its line; nothing appears twice', () => {
  const G = newRepo(path.join(BASE, 'g-app'));
  commit(G, '2026-12-10T10:00:00+07:00', 'initial');
  const cut = g(G, ['rev-parse', 'HEAD']);
  const branch = 'team/20261210-1000-g-run';
  g(G, ['checkout', '-q', '-b', branch]);
  commit(G, '2026-12-20T10:00:00+07:00', 'run work');
  commit(G, '2026-12-21T09:00:00+07:00', 'address review'); // the user fixes the open PR by hand in the kept worktree
  g(G, ['checkout', '-q', 'main']);
  commit(G, '2026-12-22T09:00:00+07:00', 'Review fixes (#5)'); // the PR is merged the next day (squash): the run's, and no activity of the run
  okIn(ENV, G, ['init']);
  writeRun(G, '20261210-1000-g-run', {
    task: 'Task of g', title: 'Polish the review', created: '2026-12-10T03:00:00Z', ended: '2026-12-20T05:00:00Z', result: 'done',
    worktree: { branch, base: 'main', base_sha: cut }, ship: { state: 'done', at: '2026-12-20T04:00:00Z', message: 'Add g feature' }, pr: { url: 'https://github.com/acme/g/pull/5', at: '2026-12-20T04:05:00Z' },
  });
  setRegistry(HOME, [G]);
  const line = 'L1 (Tool) [g-app] Done · run 20261210-1000-g-run · PR https://github.com/acme/g/pull/5';
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '21/12/2026']), '21/12/2026', '2026-12-21', 1, 0), [
    line, '   title: Polish the review', ...DRAFT, 'Daily Report 21/12:', '- (Tool) [g-app] Polish the review (Due date 21/12, Done)', // no other line: the commit is the run's, not a branch's
  ]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '20/12/2026']), '20/12/2026', '2026-12-20', 1, 0), [
    line, '   title: Polish the review', ...DRAFT, 'Daily Report 20/12:', '- (Tool) [g-app] Polish the review (Due date 20/12, Done)',
  ]);
  // 22/12: the squash-merge commit `(#5)` belongs to the run but is no activity of it: no run line, and not a task of its own
  assert.match(okIn(ENV, BASE, ['report', '--date', '22/12/2026']), /NO ITEMS: no \/team:lead run and no commit of yours on 22\/12\/2026/);
  // the in-process result says the same, with the start of the run's line = the commit's time on the 21st
  const r = collectReport([G], reportDay('21/12/2026'), { git: (args, cwd) => { const x = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' }); return { ok: x.status === 0, out: (x.stdout || '').trim(), err: (x.stderr || '').trim() }; } });
  assert.deepEqual(r.items.map((i) => [i.kind, i.run || i.branch]), [['run', '20261210-1000-g-run']]);
  assert.equal(r.items[0].start, Date.parse('2026-12-21T09:00:00+07:00'));
});

test('RV-3: a run that ships "nothing" (its branch fast-forwarded onto the base) does not take the user\'s base commits (real start → ship → end)', () => {
  const m = machine('rv3');
  const H = newRepo(path.join(mk('rv3p'), 'h-app'));
  commit(H, '2026-12-10T10:00:00+07:00', 'initial');
  okIn(m.env, H, ['init']);
  okIn(m.env, H, ['start', 'tidy the docs', '--title', 'Tidy docs']); // a real worktree + branch cut from main
  const id = onlyRun(H);
  const wt = readStatus(H, id).worktree;
  assert.ok(wt?.branch && wt.base_sha, 'start made a worktree');
  commit(H, '2026-12-18T10:00:00+07:00', 'fix typo'); // the user's own commit straight on main, after the run started
  assert.match(okIn(m.env, H, ['ship']), /SHIP: nothing/); // merges main into the run's branch: a fast-forward, no commit of its own
  okIn(m.env, H, ['end']);
  const st = readStatus(H, id);
  assert.equal(st.ship.state, 'nothing');
  assert.equal(g(H, ['rev-parse', wt.branch]), g(H, ['rev-parse', 'main']), 'premise: the run branch now points at the user\'s commit');
  assert.notEqual(wt.base_sha, g(H, ['rev-parse', 'main']));
  // move the run's own clock onto that day (the only part of this flow that carries "now")
  patchStatus(H, id, (x) => { x.created = '2026-12-18T02:00:00Z'; x.worktree.created = '2026-12-18T02:00:00Z'; x.ship.at = '2026-12-18T04:00:00Z'; x.ended = '2026-12-18T05:00:00Z'; });
  assert.deepEqual(parseReport(okIn(m.env, m.home, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    `L1 (Tool) [h-app] Done · run ${id}`, '   title: Tidy docs',
    'L2 (Tool) [h-app] Done · branch main · 1 commit(s) · base branch', '   title: -', '   commits: fix typo',
    ...DRAFT, 'Daily Report 18/12:', '- (Tool) [h-app] Tidy docs (Due date 18/12, Done)', '- (Tool) [h-app] <L2 title> (Due date 18/12, Done)',
  ]);
});

test('RV-4: a branch with no commit of its own (fresh, or behind the base) or fast-forwarded into the base never swallows the base\'s commits', () => {
  const I = newRepo(path.join(BASE, 'fresh-app'));
  commit(I, '2026-12-10T10:00:00+07:00', 'initial');
  commit(I, '2026-12-18T10:00:00+07:00', 'A on main');
  g(I, ['branch', 'feature/behind']); // cut at A: later commits of main are ahead of it, it is an ancestor of main
  commit(I, '2026-12-18T11:00:00+07:00', 'B on main');
  g(I, ['branch', 'feature/fresh']); // cut at B, no commit yet (the user just ran `git checkout -b`)
  g(I, ['checkout', '-q', '-b', 'feature/ff']); commit(I, '2026-12-18T12:00:00+07:00', 'ff work');
  g(I, ['checkout', '-q', 'main']); g(I, ['merge', '-q', '--ff-only', 'feature/ff']); // fast-forwarded: no merge commit, the branch is an ancestor of main
  commit(I, '2026-12-18T14:00:00+07:00', 'C on main');
  okIn(ENV, I, ['init']);
  setRegistry(HOME, [I]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    'L1 (Tool) [fresh-app] Done · branch main · 4 commit(s) · base branch', '   title: -', '   commits: C on main | ff work | B on main | A on main',
    ...DRAFT, 'Daily Report 18/12:', '- (Tool) [fresh-app] <L1 title> (Due date 18/12, Done)',
  ]);
  // and a real merge commit (--no-ff) keeps the branch's line next to the base's own (fixture A: feature/done; here with the base moving on afterwards)
  g(I, ['checkout', '-q', '-b', 'feature/merged', 'feature/behind']); commit(I, '2026-12-18T15:00:00+07:00', 'merged work');
  g(I, ['checkout', '-q', 'main']); g(I, ['merge', '-q', '--no-ff', '-m', 'Merge feature/merged', 'feature/merged'], '2026-12-18T16:00:00+07:00');
  commit(I, '2026-12-18T17:00:00+07:00', 'D on main');
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    'L1 (Tool) [fresh-app] Done · branch main · 5 commit(s) · base branch', '   title: -', '   commits: D on main | C on main | ff work | B on main | A on main',
    'L2 (Tool) [fresh-app] Done · branch feature/merged · 1 commit(s) · merged into main', '   title: -', '   commits: merged work',
    ...DRAFT, 'Daily Report 18/12:', '- (Tool) [fresh-app] <L1 title> (Due date 18/12, Done)', '- (Tool) [fresh-app] <L2 title> (Due date 18/12, Done)',
  ]);
});

test('a run branch fast-forwarded into the base by hand: its ship commit (subject = ship message) is not listed again as a base commit', () => {
  const J = newRepo(path.join(BASE, 'ff-app'));
  commit(J, '2026-12-10T10:00:00+07:00', 'initial');
  const cut = g(J, ['rev-parse', 'HEAD']);
  const branch = 'team/20261218-0900-j-run';
  g(J, ['checkout', '-q', '-b', branch]); commit(J, '2026-12-18T11:00:00+07:00', 'Add j thing'); // what `ship` committed
  g(J, ['checkout', '-q', 'main']); g(J, ['merge', '-q', '--ff-only', branch]); // the user merges the run into main locally: no merge commit, same hash
  okIn(ENV, J, ['init']);
  writeRun(J, '20261218-0900-j-run', {
    task: 'Add the j thing', title: 'Add j feature', created: '2026-12-18T02:00:00Z', ended: '2026-12-18T05:00:00Z', result: 'done',
    worktree: { branch, base: 'main', base_sha: cut }, ship: { state: 'local', at: '2026-12-18T04:00:00Z', message: 'Add j thing' },
  });
  setRegistry(HOME, [J]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    'L1 (Tool) [ff-app] Done · run 20261218-0900-j-run', '   title: Add j feature', ...DRAFT, 'Daily Report 18/12:', '- (Tool) [ff-app] Add j feature (Due date 18/12, Done)',
  ]);
});
test('RV-4b / F4: after a --no-ff merge only the merged branch (or the base) holds the merged work: empty branches at the merge, a deleted branch, a child branch, a branch that went on', () => {
  // one repo per case: initial (10th), feature/merged with 'merged work' (18th 10:00), merged into main with --no-ff (11:00)
  const mergedRepo = (name) => {
    const R = newRepo(path.join(BASE, name));
    commit(R, '2026-12-10T10:00:00+07:00', 'initial');
    g(R, ['checkout', '-q', '-b', 'feature/merged']); commit(R, '2026-12-18T10:00:00+07:00', 'merged work');
    g(R, ['checkout', '-q', 'main']); g(R, ['merge', '-q', '--no-ff', '-m', 'Merge feature/merged', 'feature/merged'], '2026-12-18T11:00:00+07:00');
    return R;
  };
  const check = (label, R, expected) => {
    okIn(ENV, R, ['init']); setRegistry(HOME, [R]);
    const out = parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0);
    assert.deepEqual(out.slice(0, out.indexOf(DRAFT[0])), expected.map((l) => l.replace('<R>', path.basename(R))), label);
  };
  const dm = (status, branch, n, how, ...commits) => [`L? (Tool) [<R>] ${status} · branch ${branch} · ${n} commit(s) · ${how}`, '   title: -', `   commits: ${commits.join(' | ')}`];
  const numbered = (...blocks) => blocks.flatMap((b, i) => b.map((l, k) => (k === 0 ? l.replace('L?', `L${i + 1}`) : l)));
  const merged = dm('Done', 'feature/merged', 1, 'merged into main', 'merged work');

  // (qa-1) an empty branch cut at the merge commit, sorting before the merged branch: still the merged branch's line
  const K = mergedRepo('rv4b-app'); g(K, ['branch', 'feature/a-fresh']);
  check('empty branch at the merge', K, numbered(merged));
  // the merged branch deleted afterwards, an empty branch left at the merge: the work is the base's
  const B = mergedRepo('rv4b-deleted'); g(B, ['branch', 'feature/a-fresh']); g(B, ['branch', '-d', 'feature/merged']);
  check('merged branch deleted', B, numbered(dm('Done', 'main', 1, 'base branch', 'merged work')));
  // the base goes on, another empty branch at its new tip: the merged work stays with the merged branch, the new commit is the base's
  const C = mergedRepo('rv4b-later'); g(C, ['branch', 'feature/a-fresh']); commit(C, '2026-12-18T12:00:00+07:00', 'C on main'); g(C, ['branch', 'feature/b-fresh']);
  check('base moved on', C, numbered(merged, dm('Done', 'main', 1, 'base branch', 'C on main')));
  // a child branch cut after the merge with a commit of its own, not merged: its line is its own, the merged work stays put
  const D2 = mergedRepo('rv4b-child'); g(D2, ['checkout', '-q', '-b', 'feature/a-child']); commit(D2, '2026-12-18T13:00:00+07:00', 'child work'); g(D2, ['checkout', '-q', 'main']);
  check('child branch', D2, numbered(merged, dm('Inprogress', 'feature/a-child', 1, 'not merged into main', 'child work')));
  // F4: the merged branch goes on after the merge (not merged again): 'x work' is in the base, so it is the base's and Done;
  // only 'x more' is unmerged work of the branch. Without the `isMerged` test the branch would show Inprogress with both.
  const X = newRepo(path.join(BASE, 'rv4b-went-on'));
  commit(X, '2026-12-10T10:00:00+07:00', 'initial');
  g(X, ['checkout', '-q', '-b', 'feature/x']); commit(X, '2026-12-18T10:00:00+07:00', 'x work');
  g(X, ['checkout', '-q', 'main']); g(X, ['merge', '-q', '--no-ff', '-m', 'Merge feature/x', 'feature/x'], '2026-12-18T11:00:00+07:00');
  g(X, ['checkout', '-q', 'feature/x']); commit(X, '2026-12-18T13:00:00+07:00', 'x more'); g(X, ['checkout', '-q', 'main']);
  check('merged branch went on', X, numbered(dm('Done', 'main', 1, 'base branch', 'x work'), dm('Inprogress', 'feature/x', 1, 'not merged into main', 'x more')));
});

// ---------------------------------------------------------------- projects registry (init / start / scan / remove)
test('init registers the project, `projects` lists it, a second init does not repeat it, remove forgets it', () => {
  const m = machine('reg');
  const P = path.join(mk('regp'), 'p1'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{"name":"p1"}');
  assert.match(okIn(m.env, m.home, ['projects']), /no projects registered on this machine .*projects scan/);
  assert.match(okIn(m.env, P, ['init']), new RegExp(`registered ${P} in `));
  const list = okIn(m.env, m.home, ['projects']);
  assert.match(list, /1 project\(s\) in /);
  assert.ok(list.includes(`${P} · ok · via init`), list);
  assert.deepEqual(registry(m.home).map((p) => [p.root, p.via]), [[P, 'init']]);
  assert.match(registry(m.home)[0].added, /^\d{4}-\d\d-\d\dT/);
  const again = okIn(m.env, P, ['init']);
  assert.match(again, /Nothing changed/);
  assert.doesNotMatch(again, /registered/);
  assert.equal(registry(m.home).length, 1);
  assert.match(okIn(m.env, m.home, ['projects', 'add', P]), /already registered/);
  assert.match(okIn(m.env, m.home, ['projects', 'remove', P]), /removed/);
  assert.match(okIn(m.env, m.home, ['projects', 'list']), /no projects registered/);
  badIn(m.env, m.home, ['projects', 'remove', P], /not registered/);
  // init in a folder that was set up before the registry existed registers it too (backfill without scan)
  assert.match(okIn(m.env, P, ['init']), /registered/);
  assert.equal(registry(m.home).length, 1);
});
test('start registers its project (via start), keeps the old behaviour, and records the title', () => {
  const m = machine('start');
  const P = path.join(mk('startp'), 'p2'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{"name":"p2"}');
  okIn(m.env, P, ['init']);
  okIn(m.env, P, ['projects', 'remove', P]);
  const o = okIn(m.env, P, ['start', 'thêm nút đăng xuất', '--title', 'Add logout button', '--no-worktree']);
  assert.match(o, new RegExp(`registered ${P} in `));
  assert.deepEqual(registry(m.home).map((p) => p.via), ['start']);
  const runs = fs.readdirSync(path.join(P, '.team', 'runs'));
  assert.equal(runs.length, 1);
  const st = JSON.parse(fs.readFileSync(path.join(P, '.team', 'runs', runs[0], 'status.json'), 'utf8'));
  assert.equal(st.title, 'Add logout button');
  assert.equal(st.task, 'thêm nút đăng xuất');
  assert.match(okIn(m.env, P, ['brief']), /thêm nút đăng xuất/);
  okIn(m.env, P, ['end']);
  okIn(m.env, P, ['start', 'second task', '--no-worktree']); // no --title: the key is there and empty
  const second = fs.readdirSync(path.join(P, '.team', 'runs')).filter((r) => r !== runs[0])[0];
  assert.equal(JSON.parse(fs.readFileSync(path.join(P, '.team', 'runs', second, 'status.json'), 'utf8')).title, null);
});
test('projects scan: nested projects found; node_modules, build, Library, hidden, .team/worktrees, symlinks and projects inside projects skipped; --depth', () => {
  const m = machine('scan');
  const T = mk('tree'); const OUT = mk('outside');
  const proj = (...p) => teamProject(path.join(T, ...p));
  proj('a'); proj('b', 'c', 'd');
  proj('a', '.team', 'worktrees', 'run1'); // a run's worktree copy: never a project of its own
  proj('p'); proj('p', 'sub'); // a project inside a project
  proj('node_modules', 'x'); proj('build', 'z'); proj('Library', 'l'); proj('.hidden', 'h');
  proj('e', 'f', 'g', 'h'); // 4 levels down: inside the default depth
  proj('e', 'f', 'g', 'h', 'i'); // inside a project: never reached either way
  proj('deep', 'v', 'w', 'x', 'y'); // 5 levels down
  teamProject(path.join(OUT, 'linked')); fs.symlinkSync(path.join(OUT, 'linked'), path.join(T, 'link'));
  fs.mkdirSync(path.join(T, 'locked')); teamProject(path.join(T, 'locked', 'q')); fs.chmodSync(path.join(T, 'locked'), 0o000);
  try {
    const sorted = (l) => [...l].sort();
    const o = okIn(m.env, m.home, ['projects', 'scan', T]);
    const want = [path.join(T, 'a'), path.join(T, 'b', 'c', 'd'), path.join(T, 'e', 'f', 'g', 'h'), path.join(T, 'p')];
    assert.match(o, /scan: found 4 project\(s\), 4 newly registered/);
    assert.deepEqual(sorted(registry(m.home).map((p) => p.root)), sorted(want));
    assert.ok(registry(m.home).every((p) => p.via === 'scan'));
    for (const w of want) assert.ok(o.includes(`+ ${w}`), w);
    assert.match(okIn(m.env, m.home, ['projects', 'scan', T]), /found 4 project\(s\), 0 newly registered/); // idempotent
    assert.match(okIn(m.env, m.home, ['projects', 'scan', T, '--depth', '5']), /found 5 project\(s\), 1 newly registered/);
    assert.ok(registry(m.home).some((p) => p.root === path.join(T, 'deep', 'v', 'w', 'x', 'y')));
    const shallow = machine('scan1');
    assert.match(okIn(shallow.env, shallow.home, ['projects', 'scan', T, '--depth', '1']), /found 2 project\(s\)/); // a and p
    // `remove` forgets one without touching its files
    okIn(m.env, m.home, ['projects', 'remove', path.join(T, 'a')]);
    assert.equal(registry(m.home).some((p) => p.root === path.join(T, 'a')), false);
    assert.ok(fs.existsSync(path.join(T, 'a', '.team', 'config.json')));
  } finally { fs.chmodSync(path.join(T, 'locked'), 0o755); }
  for (const d of ['0', '9', 'x', '1.5']) badIn(m.env, m.home, ['projects', 'scan', T, '--depth', d], /--depth must be a whole number from 1 to 8/);
  badIn(m.env, m.home, ['projects', 'scan', T, '--depth'], /--depth/);
  badIn(m.env, m.home, ['projects', 'scan', path.join(T, 'no-such-dir')], /not a folder/);
  badIn(m.env, m.home, ['projects', 'scan'], /Usage/);
  badIn(m.env, m.home, ['projects', 'bogus'], /Usage/);
});
test('projects scan never takes the home folder for a project; add needs .team/; list says missing / no .team/', () => {
  const m = machine('home');
  teamProject(m.home); // a .team/ right in the home folder
  assert.match(okIn(m.env, m.home, ['projects', 'scan', m.home]), /found 0 project\(s\)/);
  const P = teamProject(path.join(mk('addp'), 'x'));
  const bare = path.join(path.dirname(P), 'bare'); fs.mkdirSync(bare);
  badIn(m.env, m.home, ['projects', 'add', bare], /no \.team\/config\.json/);
  okIn(m.env, m.home, ['projects', 'add', P]);
  assert.deepEqual(registry(m.home).map((p) => p.via), ['add']);
  fs.rmSync(path.join(P, '.team'), { recursive: true });
  assert.ok(okIn(m.env, m.home, ['projects']).includes(`${P} · no .team/ · via add`));
  fs.rmSync(P, { recursive: true });
  assert.ok(okIn(m.env, m.home, ['projects']).includes(`${P} · missing · via add`));
  okIn(m.env, m.home, ['projects', 'remove', P]); // a vanished project can still be forgotten
  assert.deepEqual(registry(m.home), []);
});
test('a broken or unwritable registry never makes init or start fail (and is never overwritten)', () => {
  const m = machine('broken');
  const P = path.join(mk('brokenp'), 'p3'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{}');
  fs.mkdirSync(path.dirname(regFile(m.home)), { recursive: true });
  fs.writeFileSync(regFile(m.home), '{ not json');
  assert.doesNotMatch(okIn(m.env, P, ['init']), /registered/);
  okIn(m.env, P, ['start', 'x', '--no-worktree']);
  assert.equal(fs.readFileSync(regFile(m.home), 'utf8'), '{ not json');
  assert.match(okIn(m.env, m.home, ['projects']), /WARNING: .* is not a valid registry/);
  badIn(m.env, m.home, ['projects', 'scan', P], /not a valid registry/);
  assert.match(okIn(m.env, m.home, ['report']), /^NO PROJECTS/);
  // the registry folder cannot be created at all (a file is in its place)
  const u = machine('unwritable'); const Q = path.join(mk('unwp'), 'p4'); fs.mkdirSync(Q); fs.writeFileSync(path.join(Q, 'package.json'), '{}');
  fs.rmSync(path.join(u.home, '.ai-agents-team'), { recursive: true, force: true }); fs.writeFileSync(path.join(u.home, '.ai-agents-team'), 'in the way');
  assert.doesNotMatch(okIn(u.env, Q, ['init']), /registered/);
  assert.ok(fs.existsSync(path.join(Q, '.team', 'config.json')));
});

// ---------------------------------------------------------------- run title, config `report`, lint
test('start --title / set title: one line, 1-80 characters, no secret; the old `set` forms still work', () => {
  const m = machine('title');
  const P = path.join(mk('titlep'), 'p5'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{}');
  okIn(m.env, P, ['init']);
  const stFile = () => { const id = fs.readdirSync(path.join(P, '.team', 'runs')).filter((r) => fs.existsSync(path.join(P, '.team', 'runs', r, 'status.json'))).sort().pop(); return path.join(P, '.team', 'runs', id, 'status.json'); };
  const title = () => JSON.parse(fs.readFileSync(stFile(), 'utf8')).title;
  const runCount = () => fs.readdirSync(path.join(P, '.team', 'runs')).length;
  // a bad --title stops `start` before it creates anything
  const before1 = fs.existsSync(path.join(P, '.team', 'runs')) ? runCount() : 0;
  for (const t of ['', '   ', 'x'.repeat(81), 'two\nlines', 'Use key sk-ant-abcdefghijklmnopqrstuvwxyz']) badIn(m.env, P, ['start', 'a task', '--title', t, '--no-worktree'], /title|secret/i);
  badIn(m.env, P, ['start', 'a task', '--title'], /title/);
  assert.equal(fs.existsSync(path.join(P, '.team', 'runs')) ? runCount() : 0, before1);
  okIn(m.env, P, ['start', 'a task', '--title', 'x'.repeat(80), '--no-worktree']); // 80 is allowed
  assert.equal(title(), 'x'.repeat(80));
  assert.match(okIn(m.env, P, ['set', 'title', 'Fix logout flow']), /title = Fix logout flow/);
  assert.equal(title(), 'Fix logout flow');
  assert.equal(JSON.parse(fs.readFileSync(stFile(), 'utf8')).task, 'a task');
  assert.match(okIn(m.env, P, ['set', 'title', 'Add', 'logout', 'button']), /title = Add logout button/); // unquoted words join
  for (const t of ['', 'x'.repeat(81), 'two\nlines', 'Use key sk-ant-abcdefghijklmnopqrstuvwxyz']) {
    badIn(m.env, P, ['set', 'title', t], /title|secret/i);
    assert.equal(title(), 'Add logout button', 'a refused title leaves the old one');
  }
  badIn(m.env, P, ['set', 'title'], /title/);
  // the other `set` forms are unchanged
  assert.match(okIn(m.env, P, ['set', 'size', 'm', '--note', 'two files']), /size = M \(two files\)/);
  assert.match(okIn(m.env, P, ['set', 'next', 'qa verifies']), /qa verifies/);
  badIn(m.env, P, ['set', 'size', 'XL'], /set size S\|M\|L/);
  badIn(m.env, P, ['set', 'bogus'], /set next .* \| set size S\|M\|L .* \| set title/);
  const st = JSON.parse(fs.readFileSync(stFile(), 'utf8'));
  assert.deepEqual([st.size, st.size_note, st.next], ['M', 'two files', 'qa verifies']);
});
test('report in a project of its own: the run shows with its title, Done after `end`, and a cancelled run is left out', () => {
  const m = machine('flow');
  const P = path.join(mk('flowp'), 'ledger-tool'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{"dependencies":{"express":"4"}}');
  okIn(m.env, P, ['init']);
  const t0 = todayDmy();
  okIn(m.env, P, ['start', 'export the ledger as csv', '--title', 'Export ledger as CSV', '--no-worktree']);
  const id = fs.readdirSync(path.join(P, '.team', 'runs'))[0];
  const body = (o) => o.trimEnd().split('\n');
  const day = (o) => /^REPORT DATA (\S+) /.exec(o)[1];
  let o = okIn(m.env, m.home, ['report']);
  const dm = day(o).slice(0, 5);
  if (day(o) !== t0) return; // crossed local midnight while running: nothing sensible to compare
  assert.deepEqual(body(o).slice(1), [
    `NOTE ${P}: not a git repository: only /team:lead runs are listed`,
    `L1 (Web) [ledger-tool] Inprogress · run ${id}`, '   title: Export ledger as CSV',
    ...DRAFT, `Daily Report ${dm}:`, `- (Web) [ledger-tool] Export ledger as CSV (Due date ${dm}, Inprogress)`,
  ]);
  okIn(m.env, P, ['end']);
  o = okIn(m.env, m.home, ['report', '--date', t0]);
  assert.match(o, new RegExp(`L1 \\(Web\\) \\[ledger-tool\\] Done · run ${id}\\n {3}title: Export ledger as CSV`));
  okIn(m.env, P, ['start', 'a dropped idea', '--title', 'Drop this idea', '--no-worktree']);
  okIn(m.env, P, ['end', '--status', 'cancelled']);
  o = okIn(m.env, m.home, ['report', '--date', t0]);
  assert.doesNotMatch(o, /Drop this idea|dropped-idea/);
  assert.equal((o.match(/^L\d+ /gm) || []).length, 1);
});
test('config --set report.*: strings of at most 40 characters on one line; anything else is refused; lint catches a hand-edited one', () => {
  const m = machine('cfg');
  const P = path.join(mk('cfgp'), 'p6'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{}');
  const o = okIn(m.env, P, ['init']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(P, '.team', 'config.json'), 'utf8')).report?.name, '', 'init writes the key');
  assert.match(o, /registered/);
  const cfg = () => JSON.parse(fs.readFileSync(path.join(P, '.team', 'config.json'), 'utf8'));
  assert.match(okIn(m.env, P, ['config', '--set', 'report.name="X"']), /config updated: report\.name/);
  assert.equal(cfg().report.name, 'X');
  okIn(m.env, P, ['config', '--set', 'report.category="Mobile"']);
  assert.deepEqual([cfg().report.category, cfg().report.name], ['Mobile', 'X']);
  okIn(m.env, P, ['config', '--set', 'report.name=Plain']); // not JSON → the text itself
  assert.equal(cfg().report.name, 'Plain');
  for (const s of ['report.name=5', 'report.name=true', `report.name="${'x'.repeat(41)}"`, 'report.category=["App"]', 'report=[]', 'report.name="a\\nb"']) {
    badIn(m.env, P, ['config', '--set', s], /report/);
    assert.deepEqual([cfg().report.category, cfg().report.name], ['Mobile', 'Plain'], `${s} must not be written`);
  }
  badIn(m.env, P, ['config', '--set', 'reports.name="x"'], /unknown key/);
  okIn(m.env, P, ['config', '--set', 'approval="auto"']); // other keys unchanged
  assert.equal(cfg().approval, 'auto');
  // lint: clean first, then a hand-edited bad value
  assert.equal(runIn(m.env, P, ['lint']).status, 0, runIn(m.env, P, ['lint']).stdout);
  const c = cfg(); c.report = { category: 'App', name: 5 }; fs.writeFileSync(path.join(P, '.team', 'config.json'), JSON.stringify(c));
  const l = runIn(m.env, P, ['lint']);
  assert.notEqual(l.status, 0);
  assert.match(l.stdout + l.stderr, /report\.name must be a string/);
  c.report = { category: 'App', name: 'ok' }; fs.writeFileSync(path.join(P, '.team', 'config.json'), JSON.stringify(c));
  assert.equal(runIn(m.env, P, ['lint']).status, 0);
});

// ---------------------------------------------------------------- playbook and host files: the exact flag names
const SKILL_TEXT = () => fs.readFileSync(SKILL, 'utf8');
test('the playbook uses the real flag names (start --title, set title, report --date, projects scan) and every `node "$TEAM"` command exists', () => {
  const md = SKILL_TEXT();
  const src = fs.readFileSync(TEAM, 'utf8');
  const cmds = new Set([...src.slice(src.indexOf('const CMDS = {')).split('};')[0].matchAll(/'?([a-z][a-z-]*)'?: cmd[A-Z]\w*/g)].map((x) => x[1]));
  for (const c of ['report', 'projects', 'start', 'set', 'config']) assert.ok(cmds.has(c), `team.mjs has no command ${c}`);
  const used = new Set([...md.matchAll(/node "\$TEAM" ([a-z][a-z-]*)/g)].map((x) => x[1]));
  for (const c of used) assert.ok(cmds.has(c), `SKILL.md calls "node \\"$TEAM\\" ${c}", which team.mjs does not have`);
  for (const c of ['report', 'projects', 'start', 'set', 'config']) assert.ok(used.has(c), `SKILL.md never calls ${c}`);
  for (const text of [
    'start "<task, in the user\'s words>" --title "<2–8 word English title>"',
    'set title "<new title>"',
    'node "$TEAM" report`; add `--date dd/MM`',
    'projects scan <dir…>',
    'config --set report.name=\'"<Name>"\'',
    '`report [dd/MM]`',
  ]) assert.ok(md.includes(text), `SKILL.md lost: ${text}`);
  const fm = frontmatter(md);
  assert.equal(fm.name, 'lead');
  assert.match(fm['argument-hint'], /report \[dd\/MM\]/);
  assert.match(fm.description, /Daily Report/);
  assert.match(fm.description, /"daily report", "report cuối ngày"/);
  // the §1 start line also keeps the old form's pieces
  assert.match(md, /--host <host>/);
  // each documented form really runs: no usage error, exit 0
  const m = machine('playbook');
  const P = path.join(mk('pbp'), 'pb'); fs.mkdirSync(P); fs.writeFileSync(path.join(P, 'package.json'), '{}');
  const ex = mk('pbscan');
  assert.match(okIn(m.env, P, ['report', '--date', '18/12']), /^NO PROJECTS/);
  okIn(m.env, P, ['init']);
  assert.match(okIn(m.env, P, ['projects', 'scan', ex, P]), /scan: found/);
  okIn(m.env, P, ['start', "the user's words", '--title', 'Add logout button', '--host', 'claude', '--no-worktree']);
  okIn(m.env, P, ['set', 'title', 'Fix logout flow']);
  okIn(m.env, P, ['config', '--set', 'report.name="Name"']);
  okIn(m.env, P, ['config', '--set', 'report.category="Tool"']);
  okIn(m.env, P, ['report', '--date', '18/12']);
  assert.match(okIn(m.env, P, ['report', '--date', '18/12/2026']), /^REPORT DATA 18\/12\/2026/);
  const help = okIn(m.env, P, ['help']);
  for (const frag of ['report [--date dd/MM|dd/MM/yyyy]', 'projects [list] | add [<path>] | remove <path> | scan <dir…> [--depth 1-8]', 'start "<task>" [--title t]', 'set title "<…>"']) assert.ok(help.includes(frag), `help lost: ${frag}`);
});
test('playbook --host gemini|codex|generic|claude carries §9 Daily report, the report trigger in §1 and the --title hint', () => {
  const m = machine('pbhost');
  for (const host of ['gemini', 'codex', 'generic', 'claude']) {
    const o = okIn(m.env, m.home, ['playbook', '--host', host, 'report', '20/12']);
    assert.ok(o.includes('## 9. Daily report'), `${host}: no §9`);
    assert.match(o, /`report \[dd\/MM\]`, or the user asks for the daily report/);
    assert.match(o, /--title "<2–8 word English title>"/);
    assert.match(o, /Arguments: report 20\/12/);
    assert.ok(o.indexOf('## 9. Daily report') > o.indexOf('## 8. Learn from corrections'));
    if (host !== 'claude') assert.match(o, new RegExp(`Start runs with: node ".*team\\.mjs" start "<task>" --host ${host} --title "<2–8 word English title>"`));
  }
});
test('host pointer files mention the daily report', () => {
  const bin = '/opt/team.mjs';
  assert.match(codexPrompt({ teamBin: bin }), /^argument-hint: .*report \[dd\/MM\]/m);
  const skill = pointerSkill({ teamBin: bin, host: 'codex' });
  assert.match(skill, /^name: team-lead$/m);
  assert.match(skill, /daily report/);
  assert.match(skill, /status \| resume \| end \| report \[dd\/MM\]/);
  assert.match(agentsMdSnippet({ teamBin: bin, host: 'codex' }), /or asks for the daily report/);
  const gem = geminiExtension({ teamBin: bin, guardBin: '/opt/guard.mjs', version: '0.0.0' });
  assert.match(gem['TEAM.md'], /daily report/);
  // description lines stay valid frontmatter: no ": " or " #" inside the one-line values
  for (const fm of [frontmatter(skill), frontmatter(codexPrompt({ teamBin: bin }))]) assert.ok(Object.keys(fm).length >= 1);
  assert.match(frontmatter(skill).description, /^AI team manager\./);
});
test('package.json runs this file with `npm test`', () => {
  const scripts = JSON.parse(fs.readFileSync(PKG, 'utf8')).scripts;
  assert.ok(scripts.test.includes('plugins/team/scripts/test/report.test.mjs'), 'add this file to scripts.test');
  for (const f of ['guard', 'team', 'hosts', 'worktree', 'graph']) assert.ok(scripts.test.includes(`plugins/team/scripts/test/${f}.test.mjs`), `${f}.test.mjs dropped from scripts.test`);
});

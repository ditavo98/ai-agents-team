// node --test plugins/team/scripts/test/report.test.mjs
// Daily Report (DEC-G-041 .. DEC-G-045): the machine-wide project registry, run titles, config `report`, and the
// report of one fixed local day over fake projects: real git repos in temp folders, commits with fixed dates right
// around midnight, TZ=Asia/Ho_Chi_Minh (+07:00, no DST), so a UTC date slip shows up. Labels are (App) [<app name>] and the
// status is Done or In Progress; worktrees that share one repository (git worktree add, a bare remote for pushed vs not
// pushed) read only their own branch. Also the playbook's flag names and the field names the docs promise.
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
const README = path.resolve(SCRIPTS, '..', '..', '..', 'README.md');
const REPORT_SRC = path.join(SCRIPTS, 'lib', 'report.mjs');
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
/**
 * A commit with a body, files written, files removed (`rm`) and files renamed (`mv`); with none of them it is an empty
 * commit. Message = subject, then the body as its own paragraph.
 */
function commitFiles(dir, date, subject, { body = '', files = {}, rm = [], mv = [] } = {}) {
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
    g(dir, ['add', '--', f], date);
  }
  for (const f of rm) g(dir, ['rm', '-q', '--', f], date);
  for (const [from, to] of mv) { fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true }); g(dir, ['mv', from, to], date); }
  g(dir, ['commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : [])], date);
}
/** The abbreviated hash the report prints (%h) of a ref. */
const shortHash = (dir, ref = 'HEAD') => g(dir, ['log', '-1', '--format=%h', ref]);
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
let LBL = 0;
/** A fake project folder (unique name) holding the given files (relative path → content). */
function labelProj(files = {}) {
  const d = path.join(BASE, `lbl-${++LBL}`); fs.mkdirSync(d, { recursive: true });
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  return d;
}
const plist = (name) => `<?xml version="1.0"?>\n<plist version="1.0"><dict>\n<key>CFBundleName</key><string>raw</string>\n<key>CFBundleDisplayName</key>\n  <string>${name}</string>\n</dict></plist>\n`;
const strings = (name) => `<resources>\n  <string name="other">x</string>\n  <string name="app_name">${name}</string>\n</resources>\n`;
const manifest = (label) => `<manifest><application android:label="${label}" android:icon="@mipmap/ic"></application></manifest>\n`;
const nameOf = (files, cfg = {}) => { const d = labelProj(files); const l = projectLabel(d, cfg); return { ...l, dir: d }; };

test('projectLabel: the category is App for every stack; only report.category changes it (DEC-G-044)', () => {
  const pkg = (...deps) => ({ 'package.json': JSON.stringify({ dependencies: Object.fromEntries(deps.map((x) => [x, '1'])) }) });
  const cases = {
    flutter: { 'pubspec.yaml': 'name: x\ndependencies:\n  flutter:\n    sdk: flutter\n' }, rn: pkg('react-native'), web: pkg('react'), next: pkg('next'),
    plainJs: pkg('lodash'), python: { 'requirements.txt': 'x' }, rust: { 'Cargo.toml': '[package]' }, empty: {}, gradle: { 'settings.gradle': '' },
  };
  for (const [k, files] of Object.entries(cases)) assert.equal(projectLabel(labelProj(files), {}).category, 'App', k);
  const react = labelProj(pkg('react'));
  for (const stack of [{ name: 'js', dir: '' }, { name: 'python', dir: '' }, { name: 'other', dir: '' }]) assert.equal(projectLabel(react, { stack }).category, 'App', stack.name);
  assert.equal(projectLabel(react).category, 'App'); // no config at all
  assert.equal(projectLabel(react, null).category, 'App');
  assert.deepEqual(projectLabel(react, { report: { category: ' Mobile ', name: ' Shop ' } }), { category: 'Mobile', name: 'Shop' }); // trimmed
  assert.deepEqual(projectLabel(react, { report: { category: '', name: 'Shop' } }), { category: 'App', name: 'Shop' });
  assert.equal(projectLabel(react, { report: { category: 'Tool', name: '' } }).category, 'Tool');
  assert.equal(projectLabel(react, { report: { category: '   ', name: '' } }).category, 'App'); // blank = unset
});
test('projectLabel: the name is the app display name, one case per source (DEC-G-044)', () => {
  const sh = (line) => ({ 'mobile-ci/mobile.config.sh': `#!/usr/bin/env bash\n${line}\nBUNDLE=com.example\n` });
  // a. mobile-ci/mobile.config.sh APP_NAME
  assert.equal(nameOf(sh('APP_NAME="${APP_NAME:-MyApp}"')).name, 'MyApp');
  assert.equal(nameOf(sh('APP_NAME="Demo Shop"')).name, 'Demo Shop');
  assert.equal(nameOf(sh('export APP_NAME="${APP_NAME:-Notes Pro}"  # shown in the store')).name, 'Notes Pro');
  assert.equal(nameOf(sh('  APP_NAME=\'${APP_NAME-Single}\'')).name, 'Single'); // indented, single quotes, ${X-default}
  assert.equal(nameOf(sh('APP_NAME="${APP_NAME:=Assigned}"')).name, 'Assigned');
  assert.equal(nameOf(sh('APP_NAME=Bare # comment')).name, 'Bare'); // unquoted: up to the first space
  assert.equal(nameOf(sh('# APP_NAME="Commented"\nAPP_NAME="Real"')).name, 'Real'); // a comment is not an assignment
  assert.equal(nameOf(sh('APP_NAME="First"\nAPP_NAME="Second"')).name, 'First'); // the first assignment
  // b. Capacitor
  assert.equal(nameOf({ 'capacitor.config.json': JSON.stringify({ appId: 'a.b', appName: 'Cap Json' }) }).name, 'Cap Json');
  assert.equal(nameOf({ 'capacitor.config.ts': "const config: CapacitorConfig = {\n  appId: 'a.b',\n  appName: 'Cap TS',\n  webDir: 'dist',\n};\nexport default config;\n" }).name, 'Cap TS');
  assert.equal(nameOf({ 'capacitor.config.js': 'module.exports = { appName: "Cap JS" };\n' }).name, 'Cap JS');
  assert.equal(nameOf({ 'capacitor.config.ts': 'export default { appName: `Cap Tick` };\n' }).name, 'Cap Tick');
  // c. app.json: expo.name, else displayName
  assert.equal(nameOf({ 'app.json': JSON.stringify({ expo: { name: 'Expo App', slug: 'x' }, displayName: 'RN Name' }) }).name, 'Expo App');
  assert.equal(nameOf({ 'app.json': JSON.stringify({ name: 'rn_slug', displayName: 'RN Name' }) }).name, 'RN Name');
  assert.equal(nameOf({ 'app.json': JSON.stringify({ expo: { slug: 'x' }, displayName: 'RN Fallback' }) }).name, 'RN Fallback');
  // d. iOS Info.plist: Runner first, then the other targets by name
  assert.equal(nameOf({ 'ios/Runner/Info.plist': plist('Runner App') }).name, 'Runner App');
  assert.equal(nameOf({ 'ios/Runner/Info.plist': plist('Tom &amp; Jerry') }).name, 'Tom & Jerry'); // entities decoded
  assert.equal(nameOf({ 'ios/Runner/Info.plist': plist('Runner App'), 'ios/Alpha/Info.plist': plist('Alpha App') }).name, 'Runner App');
  assert.equal(nameOf({ 'ios/Zed/Info.plist': plist('Zed App'), 'ios/Beta/Info.plist': plist('Beta App') }).name, 'Beta App'); // by name
  // e. Android: strings.xml app_name, in android/app first then app/; then android:label (real text only)
  assert.equal(nameOf({ 'android/app/src/main/res/values/strings.xml': strings('Droid') }).name, 'Droid');
  assert.equal(nameOf({ 'app/src/main/res/values/strings.xml': strings('Droid Native') }).name, 'Droid Native');
  assert.equal(nameOf({ 'android/app/src/main/res/values/strings.xml': strings('Flutter Side'), 'app/src/main/res/values/strings.xml': strings('Native Side') }).name, 'Flutter Side');
  assert.equal(nameOf({ 'android/app/src/main/AndroidManifest.xml': manifest('Manifest Label') }).name, 'Manifest Label');
  assert.equal(nameOf({ 'android/app/src/main/res/values/strings.xml': strings('From Strings'), 'android/app/src/main/AndroidManifest.xml': manifest('From Manifest') }).name, 'From Strings');
  // f. package.json productName
  assert.equal(nameOf({ 'package.json': JSON.stringify({ name: 'pkg-name', productName: 'Product Name' }) }).name, 'Product Name');
});
test('projectLabel: sources are tried in order a → f; stack.dir (the app folder) is read too; report.name always wins', () => {
  const all = {
    'mobile-ci/mobile.config.sh': 'APP_NAME="A Config"\n', 'capacitor.config.json': '{"appName":"B Capacitor"}', 'app.json': '{"expo":{"name":"C Expo"}}',
    'ios/Runner/Info.plist': plist('D Plist'), 'android/app/src/main/res/values/strings.xml': strings('E Strings'), 'package.json': '{"productName":"F Product"}',
  };
  const d = labelProj(all);
  const order = ['mobile-ci/mobile.config.sh', 'capacitor.config.json', 'app.json', 'ios/Runner/Info.plist', 'android/app/src/main/res/values/strings.xml', 'package.json'];
  const names = ['A Config', 'B Capacitor', 'C Expo', 'D Plist', 'E Strings', 'F Product'];
  order.forEach((f, i) => { assert.equal(projectLabel(d, {}).name, names[i], `before removing ${f}`); fs.rmSync(path.join(d, f)); });
  assert.equal(projectLabel(d, {}).name, path.basename(d)); // nothing left: the folder name
  // stack.dir: the app lives in a sub folder (Flutter-style layouts)
  const sub = labelProj({ 'app/mobile-ci/mobile.config.sh': 'APP_NAME="Sub Config"\n', 'package.json': '{"productName":"Root Product"}' });
  assert.equal(projectLabel(sub, { stack: { name: 'other', dir: 'app' } }).name, 'Sub Config'); // source order beats folder order
  assert.equal(projectLabel(sub, { stack: { name: 'other', dir: '' } }).name, 'Root Product'); // no dir: only the root
  const sub2 = labelProj({ 'app/package.json': '{"productName":"Sub Product"}' });
  assert.equal(projectLabel(sub2, { stack: { name: 'js', dir: 'app' } }).name, 'Sub Product');
  const both = labelProj({ 'mobile-ci/mobile.config.sh': 'APP_NAME="Root Wins"\n', 'app/mobile-ci/mobile.config.sh': 'APP_NAME="Sub Loses"\n' });
  assert.equal(projectLabel(both, { stack: { name: 'other', dir: 'app' } }).name, 'Root Wins'); // same source: the root first
  assert.equal(projectLabel(d, { report: { name: ' Chosen ' } }).name, 'Chosen');
  assert.equal(projectLabel(labelProj(all), { report: { name: 'Chosen' } }).name, 'Chosen'); // config beats every file
  assert.equal(projectLabel(labelProj(all), { report: { name: '' } }).name, 'A Config'); // blank = unset
});
test('projectLabel: a name that is not a real display name is skipped: unexpanded variable, @string reference, too long, several lines', () => {
  // each bad value falls through to the next source (here package.json productName), or to the folder name
  const next = { 'package.json': '{"productName":"Next Source"}' };
  assert.equal(nameOf({ ...next, 'mobile-ci/mobile.config.sh': 'APP_NAME="$NAME"\n' }).name, 'Next Source'); // a shell variable
  assert.equal(nameOf({ ...next, 'mobile-ci/mobile.config.sh': 'APP_NAME="${APP_NAME:-$OTHER}"\n' }).name, 'Next Source');
  assert.equal(nameOf({ ...next, 'ios/Runner/Info.plist': plist('$(PRODUCT_NAME)') }).name, 'Next Source'); // an Xcode build setting
  assert.equal(nameOf({ ...next, 'android/app/src/main/AndroidManifest.xml': manifest('@string/app_name') }).name, 'Next Source'); // a resource reference
  assert.equal(nameOf({ ...next, 'android/app/src/main/res/values/strings.xml': strings('@string/other') }).name, 'Next Source');
  assert.equal(nameOf({ ...next, 'capacitor.config.json': JSON.stringify({ appName: 'x'.repeat(41) }) }).name, 'Next Source'); // > 40 characters
  assert.equal(nameOf({ ...next, 'android/app/src/main/res/values/strings.xml': strings('Line one\nline two') }).name, 'Next Source'); // not one line
  assert.equal(nameOf({ ...next, 'capacitor.config.json': JSON.stringify({ appName: '   ' }) }).name, 'Next Source'); // blank
  assert.equal(nameOf({ 'capacitor.config.json': JSON.stringify({ appName: 'x'.repeat(40) }) }).name, 'x'.repeat(40)); // 40 is fine
  // a strings.xml with no usable name falls through to the manifest label
  assert.equal(nameOf({ 'android/app/src/main/res/values/strings.xml': strings('@string/other'), 'android/app/src/main/AndroidManifest.xml': manifest('Label B') }).name, 'Label B');
  // Info.plist: an unusable Runner name lets the next iOS target answer
  assert.equal(nameOf({ 'ios/Runner/Info.plist': plist('$(PRODUCT_NAME)'), 'ios/Zed/Info.plist': plist('Zed Target') }).name, 'Zed Target');
  // no source at all, or unreadable ones: the folder name, still App
  const lonely = nameOf({ 'README.md': 'x', 'package.json': '{ not json', 'app.json': '[]' });
  assert.deepEqual([lonely.category, lonely.name], ['App', path.basename(lonely.dir)]);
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
      { kind: 'branch', category: 'App', name: 'shop', root: '/x/b', status: 'In Progress', title: null, start: 2, branch: 'feature/cart', base: 'main', merged: false, commits: ['fix cart total', 'add coupon field'] },
      { kind: 'branch', category: 'App', name: 'shop', root: '/x/b', status: 'Done', title: null, start: 3, branch: 'feature/done', base: 'main', merged: true, commits: Array.from({ length: 10 }, (_, i) => `c${i}`) },
      { kind: 'branch', category: 'App', name: 'shop', root: '/x/b', status: 'Done', title: null, start: 4, branch: 'main', base: 'main', merged: true, commits: ['one'] },
      { kind: 'run', category: 'Tool', name: 'tool', root: '/x/d', status: 'In Progress', title: null, start: 5, run: 'r-2', task: longTask, pr: null },
    ],
    skipped: [{ root: '/x/c', why: 'folder not found' }],
    notes: [{ root: '/x/b', note: 'not a git repository: only /team:lead runs are listed' }],
  };
  const out = renderReport(result, day, { teamBin: '/opt/team.mjs' }).split('\n');
  assert.deepEqual(out, [
    `REPORT DATA 18/12/2026 · local day 2026-12-18 (${tz}) · projects 4 · skipped 1`,
    'SKIP /x/c: folder not found · forget it: node "/opt/team.mjs" projects remove "/x/c"',
    'NOTE /x/b: not a git repository: only /team:lead runs are listed',
    'L1 (App) [CurtainOn] Done · run 20261218-0900-x · PR https://github.com/o/r/pull/9',
    '   title: Release new version',
    '   task: t', // a run always has its task line, with or without a title
    'L2 (App) [shop] In Progress · branch feature/cart · 2 commit(s) · not merged into main',
    '   title: -',
    '   commits: fix cart total | add coupon field',
    'L3 (App) [shop] Done · branch feature/done · 10 commit(s) · merged into main',
    '   title: -',
    '   commits: c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7', // at most 8 subjects
    'L4 (App) [shop] Done · branch main · 1 commit(s) · base branch',
    '   title: -',
    '   commits: one',
    'L5 (Tool) [tool] In Progress · run r-2',
    '   title: -',
    `   task: ${'a'.repeat(250)} ${'b'.repeat(48)}…`, // newline → space, 300 characters at most (the last one is the ellipsis)
    ...DRAFT, 'Daily Report 18/12:',
    // every line is a placeholder, also the one of a run that already has a title (the lead writes them all)
    '- (App) [CurtainOn] <L1 title> (Due date 18/12, Done)',
    '- (App) [shop] <L2 title> (Due date 18/12, In Progress)',
    '- (App) [shop] <L3 title> (Due date 18/12, Done)',
    '- (App) [shop] <L4 title> (Due date 18/12, Done)',
    '- (Tool) [tool] <L5 title> (Due date 18/12, In Progress)',
  ]);
  assert.equal(out[17].length, '   task: '.length + 300);
});
test('renderReport: plan:, ship:, bodies:, docs:, repo: and the push state, line by line', () => {
  const day = reportDay('21/12/2026');
  const items = [
    { kind: 'run', category: 'App', name: 'MyApp', root: '/r/k', status: 'In Progress', title: 'Short name', start: 1, run: 'r1', task: 'Task text', pr: null, plan: '/r/k/.team/runs/r1/PLAN.md', ship: 'v1.0: ship message' },
    { kind: 'run', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 2, run: 'r2', task: 'Only a task', pr: 'https://github.com/o/r/pull/2', plan: null, ship: null },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 3, branch: 'apps/myapp', base: 'apps/myapp', merged: true, pushed: true, upstream: 'origin/apps/myapp',
      commits: ['Update terms', 'Create filter task'], bodies: [{ h: 'abc1234', text: 'Cause one. Fix one.' }, { h: 'def5678', text: 'Second body' }],
      docs: [{ h: '1234abc', path: 'docs/terms_task.md' }, { h: '5678def', path: 'docs/filter_task.md' }] },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'In Progress', title: null, start: 4, branch: 'apps/myapp', base: 'apps/myapp', merged: true, pushed: false, upstream: 'origin/apps/myapp',
      commits: ['Local only'], bodies: [], docs: [] },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 5, branch: 'feature/many', base: 'main', merged: true,
      commits: ['m'], bodies: Array.from({ length: 10 }, (_, i) => ({ h: `b${i}`, text: `body ${i}` })), docs: Array.from({ length: 10 }, (_, i) => ({ h: `d${i}`, path: `docs/f${i}.md` })) },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 6, branch: 'feature/docs-only', base: 'main', merged: true, commits: ['d'], docs: [{ h: 'f00', path: 'a.md' }] },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 7, branch: 'feature/bodies-only', base: 'main', merged: true, commits: ['b'], bodies: [{ h: 'f01', text: 'only a body' }] },
    { kind: 'branch', category: 'App', name: 'MyApp', root: '/r/k', status: 'Done', title: null, start: 8, branch: 'feature/none', base: 'main', merged: true, commits: ['n'] }, // fields missing altogether
  ];
  const out = renderReport({ projects: 1, items, skipped: [], notes: [] }, day, { teamBin: '/opt/team.mjs' }).split('\n').slice(1);
  assert.deepEqual(out.slice(0, out.indexOf(DRAFT[0])), [
    'L1 (App) [MyApp] In Progress · run r1',
    '   title: Short name',
    '   task: Task text',
    '   plan: /r/k/.team/runs/r1/PLAN.md',
    '   ship: v1.0: ship message',
    'L2 (App) [MyApp] Done · run r2 · PR https://github.com/o/r/pull/2', // no plan, no ship: only title and task
    '   title: -',
    '   task: Only a task',
    'L3 (App) [MyApp] Done · branch apps/myapp · 2 commit(s) · base branch · pushed to origin/apps/myapp',
    '   title: -',
    '   commits: Update terms | Create filter task',
    '   bodies: abc1234 Cause one. Fix one. | def5678 Second body',
    '   docs: 1234abc:docs/terms_task.md | 5678def:docs/filter_task.md',
    '   repo: /r/k',
    'L4 (App) [MyApp] In Progress · branch apps/myapp · 1 commit(s) · base branch · not pushed to origin/apps/myapp',
    '   title: -',
    '   commits: Local only', // empty bodies and docs: no such line, and no repo line
    'L5 (App) [MyApp] Done · branch feature/many · 1 commit(s) · merged into main',
    '   title: -',
    '   commits: m',
    `   bodies: ${Array.from({ length: 8 }, (_, i) => `b${i} body ${i}`).join(' | ')}`, // at most 8 of each
    `   docs: ${Array.from({ length: 8 }, (_, i) => `d${i}:docs/f${i}.md`).join(' | ')}`,
    '   repo: /r/k',
    'L6 (App) [MyApp] Done · branch feature/docs-only · 1 commit(s) · merged into main',
    '   title: -', '   commits: d', '   docs: f00:a.md', '   repo: /r/k',
    'L7 (App) [MyApp] Done · branch feature/bodies-only · 1 commit(s) · merged into main',
    '   title: -', '   commits: b', '   bodies: f01 only a body', '   repo: /r/k',
    'L8 (App) [MyApp] Done · branch feature/none · 1 commit(s) · merged into main',
    '   title: -', '   commits: n',
  ]);
  assert.deepEqual(out.slice(out.indexOf(DRAFT[0])), [
    ...DRAFT, 'Daily Report 21/12:',
    ...items.map((it, i) => `- (App) [MyApp] <L${i + 1} title> (Due date 21/12, ${it.status})`),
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
  assert.ok(r.items.every((i) => i.kind === 'run' && i.status === 'In Progress' || i.run === 'in-ended'));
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
  // the bodies/docs log names its commits (--no-walk), so it has no --since; every other non-first-parent log does
  const walkless = logs.filter((x) => x.args.some((a) => a.startsWith('--no-walk')));
  for (const c of logs.filter((x) => !x.args.includes('--first-parent') && !walkless.includes(x))) assert.ok(c.args.includes('--since=2026-12-18T00:00:00+07:00'), `--since carries the local offset, not Z: ${c.args.join(' ')}`);
  const branchLog = logs.find((c) => c.args.includes('--no-merges') && c.args.includes('refs/heads/main'));
  assert.deepEqual(branchLog.args.slice(-2), ['--', '.']);
  assert.ok(branchLog.args.includes('--format=%H%x1f%ae%x1f%aI%x1f%s'));
  assert.equal(r.items.filter((i) => i.kind === 'branch').length, 3);
  // one --no-walk log for the commits of every branch line: bodies and docs, --name-status (a deleted doc is dropped by us, so a commit with no file left keeps its body)
  assert.equal(walkless.length, 1);
  assert.ok(walkless[0].args.includes('--name-status') && !walkless[0].args.some((a) => a.startsWith('--diff-filter')));
  assert.equal(walkless[0].args.filter((a) => /^[0-9a-f]{40}$/.test(a)).length, r.items.filter((i) => i.kind === 'branch').reduce((n, i) => n + i.commits.length, 0));
  // the shared-repository probe runs once per project; a project of its own gets no trunk exclusion on its logs
  assert.equal(calls.filter((c) => c.args.includes('--show-toplevel')).length, 1);
  assert.deepEqual(calls.find((c) => c.args.includes('--show-toplevel')).args, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir']);
  assert.ok(!calls.some((c) => c.args.some((a) => String(a).startsWith('^'))), 'a repository that is not shared reads every branch as it always did');
  assert.ok(branchLog && logs.some((c) => c.args.includes('refs/heads/feature/cart') && c.args.includes('--no-merges')), 'every branch of a project of its own is read');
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
    'L2 (App) [CurtainOn] In Progress · run 20261218-0030-cart-rounding', // created 17T17:30Z = 00:30 local on the 18th
    '   title: -',
    '   task: Fix cart total rounding bug',
    'L3 (App) [CurtainOn] Done · run 20261218-0900-release-flow · PR https://github.com/acme/curtain/pull/12',
    '   title: Release new version',
    '   task: Release the new version', // the task is there even though the run has a title
    '   ship: Ship the release flow body', // the ship message on one line; no `plan:` line: these runs have no PLAN.md
    'L4 (App) [CurtainOn] In Progress · run 20261218-1030-no-pr-yet', // done, has a worktree, no PR; its ship has no message
    '   title: -',
    '   task: Open the PR later',
    'L5 (App) [CurtainOn] In Progress · run 20261215-1000-long-task', // open since the 15th, a phase on the 18th
    '   title: -',
    '   task: Long running task',
    'L6 (App) [CurtainOn] In Progress · run 20261218-1130-dark-mode · PR https://github.com/acme/curtain/pull/13', // ended on the 19th: still open at the end of the 18th (the PR is shown as it is today)
    '   title: Add dark mode',
    '   task: Add a dark mode',
    'L7 (App) [CurtainOn] In Progress · branch feature/cart · 2 commit(s) · not merged into main',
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
    'L11 (App) [shop] In Progress · run 20261218-1600-shop-checkout', // a web project is an App too: the label no longer follows the stack
    '   title: -',
    '   task: Add checkout page with coupons',
    ...DRAFT, 'Daily Report 18/12:',
    '- (App) [CurtainOn] <L1 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L2 title> (Due date 18/12, In Progress)',
    '- (App) [CurtainOn] <L3 title> (Due date 18/12, Done)', // also the run that has a title: the lead rewrites every line
    '- (App) [CurtainOn] <L4 title> (Due date 18/12, In Progress)',
    '- (App) [CurtainOn] <L5 title> (Due date 18/12, In Progress)',
    '- (App) [CurtainOn] <L6 title> (Due date 18/12, In Progress)',
    '- (App) [CurtainOn] <L7 title> (Due date 18/12, In Progress)',
    '- (App) [CurtainOn] <L8 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L9 title> (Due date 18/12, Done)',
    '- (App) [CurtainOn] <L10 title> (Due date 18/12, Done)',
    '- (App) [shop] <L11 title> (Due date 18/12, In Progress)',
  ]);
});
test('report --date 19/12/2026: the same projects one local day later', () => {
  setRegistry(HOME, [A, B, C]);
  const lines = parseReport(okIn(ENV, BASE, ['report', '--date', '19/12/2026']), '19/12/2026', '2026-12-19', 3, 1);
  assert.deepEqual(lines, [
    skipLine(C, 'folder not found'),
    `NOTE ${B}: not a git repository: only /team:lead runs are listed`,
    'L1 (App) [CurtainOn] In Progress · run 20261219-0005-weekly-digest', // 17:05Z on the 18th = 00:05 local on the 19th
    '   title: -',
    '   task: Prepare weekly digest',
    'L2 (App) [CurtainOn] Done · branch main · 1 commit(s) · base branch', // 00:10 local on the 19th = 17:10Z on the 18th
    '   title: -',
    '   commits: after midnight',
    'L3 (App) [CurtainOn] Done · run 20261218-1130-dark-mode · PR https://github.com/acme/curtain/pull/13', // ended on the 19th, PR open
    '   title: Add dark mode',
    '   task: Add a dark mode',
    ...DRAFT, 'Daily Report 19/12:',
    '- (App) [CurtainOn] <L1 title> (Due date 19/12, In Progress)',
    '- (App) [CurtainOn] <L2 title> (Due date 19/12, Done)',
    '- (App) [CurtainOn] <L3 title> (Due date 19/12, Done)',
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
    'L1 (App) [rem-app] Done · branch feature/z · 1 commit(s) · merged into main',
    '   title: -', '   commits: z work',
    // 'x work' was fast-forwarded into origin/main (RV-4): it sits on the base's first-parent line, so it is the base's own, not feature/x's;
    // 'remote only fix' is there too, and is also on the unmerged feature/wip
    'L2 (App) [rem-app] Done · branch main · 2 commit(s) · base branch',
    '   title: -', '   commits: remote only fix | x work',
    'L3 (App) [rem-app] In Progress · branch feature/y · 1 commit(s) · not merged into main', // author ME@EXAMPLE.COM counts
    '   title: -', '   commits: y work',
    'L4 (App) [rem-app] In Progress · branch feature/wip · 1 commit(s) · not merged into main',
    '   title: -', '   commits: wip thing',
    ...DRAFT, 'Daily Report 18/12:',
    '- (App) [rem-app] <L1 title> (Due date 18/12, Done)', '- (App) [rem-app] <L2 title> (Due date 18/12, Done)',
    '- (App) [rem-app] <L3 title> (Due date 18/12, In Progress)', '- (App) [rem-app] <L4 title> (Due date 18/12, In Progress)',
  ]);
});
test('report: no git user.email → a NOTE, the commits are left out, the runs stay', () => {
  setRegistry(HOME, [F]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    `NOTE ${F}: git user.email is not set: commits outside /team:lead runs are left out (git config user.email <your email>)`,
    'L1 (App) [no-email-app] In Progress · run 20261218-1200-no-email-run', '   title: -', '   task: Check email note',
    ...DRAFT, 'Daily Report 18/12:', '- (App) [no-email-app] <L1 title> (Due date 18/12, In Progress)',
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

test('RV-1: a cancelled run is left out only while it is closed; cancel → resume → report shows it In Progress (real CLI flow)', () => {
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
    `L1 (App) [resumed-app] In Progress · run ${id}`, '   title: Try new idea', '   task: try the new idea',
    ...DRAFT, `Daily Report ${dm}:`, `- (App) [resumed-app] <L1 title> (Due date ${dm}, In Progress)`,
  ]);
  // it ends again, this time done: Done
  okIn(m.env, P, ['end']);
  o = okIn(m.env, m.home, ['report', '--date', t0]);
  assert.match(o, new RegExp(`L1 \\(App\\) \\[resumed-app\\] Done · run ${id}\\n {3}title: Try new idea\\n {3}task: try the new idea`));
});
test('RV-1: hand-written states: cancelled with `ended` = gone on every day, cancelled without `ended` (resumed) = In Progress', () => {
  const P = teamProject(path.join(BASE, 'rv1-unit'));
  const IN = '2026-12-18T05:00:00Z';
  writeRun(P, 'resumed', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: null, phases: { build: { status: 'running', at: IN } } });
  writeRun(P, 'resumed-idle', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: null }); // no activity that day: not listed, like any idle run
  writeRun(P, 'closed', { created: '2026-12-10T03:00:00Z', result: 'cancelled', ended: IN, phases: { build: { status: 'ok', at: IN } } });
  const r = collectReport([P], reportDay('18/12/2026'), { git: noGit });
  assert.deepEqual(r.items.map((i) => [i.run, i.status]), [['resumed', 'In Progress']]);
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
  const line = ['L1 (App) [g-app] Done · run 20261210-1000-g-run · PR https://github.com/acme/g/pull/5', '   title: Polish the review', '   task: Task of g', '   ship: Add g feature'];
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '21/12/2026']), '21/12/2026', '2026-12-21', 1, 0), [
    ...line, ...DRAFT, 'Daily Report 21/12:', '- (App) [g-app] <L1 title> (Due date 21/12, Done)', // no other line: the commit is the run's, not a branch's
  ]);
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '20/12/2026']), '20/12/2026', '2026-12-20', 1, 0), [
    ...line, ...DRAFT, 'Daily Report 20/12:', '- (App) [g-app] <L1 title> (Due date 20/12, Done)',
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
    `L1 (App) [h-app] Done · run ${id}`, '   title: Tidy docs', '   task: tidy the docs',
    'L2 (App) [h-app] Done · branch main · 1 commit(s) · base branch', '   title: -', '   commits: fix typo',
    ...DRAFT, 'Daily Report 18/12:', '- (App) [h-app] <L1 title> (Due date 18/12, Done)', '- (App) [h-app] <L2 title> (Due date 18/12, Done)',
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
    'L1 (App) [fresh-app] Done · branch main · 4 commit(s) · base branch', '   title: -', '   commits: C on main | ff work | B on main | A on main',
    ...DRAFT, 'Daily Report 18/12:', '- (App) [fresh-app] <L1 title> (Due date 18/12, Done)',
  ]);
  // and a real merge commit (--no-ff) keeps the branch's line next to the base's own (fixture A: feature/done; here with the base moving on afterwards)
  g(I, ['checkout', '-q', '-b', 'feature/merged', 'feature/behind']); commit(I, '2026-12-18T15:00:00+07:00', 'merged work');
  g(I, ['checkout', '-q', 'main']); g(I, ['merge', '-q', '--no-ff', '-m', 'Merge feature/merged', 'feature/merged'], '2026-12-18T16:00:00+07:00');
  commit(I, '2026-12-18T17:00:00+07:00', 'D on main');
  assert.deepEqual(parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 1, 0), [
    'L1 (App) [fresh-app] Done · branch main · 5 commit(s) · base branch', '   title: -', '   commits: D on main | C on main | ff work | B on main | A on main',
    'L2 (App) [fresh-app] Done · branch feature/merged · 1 commit(s) · merged into main', '   title: -', '   commits: merged work',
    ...DRAFT, 'Daily Report 18/12:', '- (App) [fresh-app] <L1 title> (Due date 18/12, Done)', '- (App) [fresh-app] <L2 title> (Due date 18/12, Done)',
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
    'L1 (App) [ff-app] Done · run 20261218-0900-j-run', '   title: Add j feature', '   task: Add the j thing', '   ship: Add j thing',
    ...DRAFT, 'Daily Report 18/12:', '- (App) [ff-app] <L1 title> (Due date 18/12, Done)',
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
  const dm = (status, branch, n, how, ...commits) => [`L? (App) [<R>] ${status} · branch ${branch} · ${n} commit(s) · ${how}`, '   title: -', `   commits: ${commits.join(' | ')}`];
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
  check('child branch', D2, numbered(merged, dm('In Progress', 'feature/a-child', 1, 'not merged into main', 'child work')));
  // F4: the merged branch goes on after the merge (not merged again): 'x work' is in the base, so it is the base's and Done;
  // only 'x more' is unmerged work of the branch. Without the `isMerged` test the branch would show In Progress with both.
  const X = newRepo(path.join(BASE, 'rv4b-went-on'));
  commit(X, '2026-12-10T10:00:00+07:00', 'initial');
  g(X, ['checkout', '-q', '-b', 'feature/x']); commit(X, '2026-12-18T10:00:00+07:00', 'x work');
  g(X, ['checkout', '-q', 'main']); g(X, ['merge', '-q', '--no-ff', '-m', 'Merge feature/x', 'feature/x'], '2026-12-18T11:00:00+07:00');
  g(X, ['checkout', '-q', 'feature/x']); commit(X, '2026-12-18T13:00:00+07:00', 'x more'); g(X, ['checkout', '-q', 'main']);
  check('merged branch went on', X, numbered(dm('Done', 'main', 1, 'base branch', 'x work'), dm('In Progress', 'feature/x', 1, 'not merged into main', 'x more')));
});

// ---------------------------------------------------------------- DEC-G-044 / DEC-G-045: run fields, bodies and docs, app names, worktrees that share a repository
/** A git runner like team.mjs's, recording every call when `calls` is given. */
const gitRunner = (calls) => (args, cwd) => {
  calls?.push({ args, cwd });
  const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
};
test('a run item carries plan (only when its PLAN.md exists) and ship (one line, at most 300 characters, none when blank)', () => {
  const P = teamProject(path.join(BASE, 'run-fields'));
  const IN = '2026-12-18T03:00:00Z';
  writeRun(P, 'r-plan', { created: IN, ended: null, ship: { state: 'verify', at: IN, message: `Ship the thing\n\n${'long body '.repeat(60)}` } });
  fs.writeFileSync(path.join(P, '.team', 'runs', 'r-plan', 'PLAN.md'), '# Plan\n');
  writeRun(P, 'r-blank', { created: IN, ended: null, ship: { state: 'verify', at: IN, message: '  \n ' } });
  writeRun(P, 'r-multi', { created: IN, ended: null, ship: { state: 'done', at: IN, message: 'first line\nsecond line' } });
  writeRun(P, 'r-none', { created: IN, ended: null });
  const by = Object.fromEntries(collectReport([P], reportDay('18/12/2026'), { git: noGit }).items.map((i) => [i.run, i]));
  assert.equal(by['r-plan'].plan, path.join(P, '.team', 'runs', 'r-plan', 'PLAN.md'));
  assert.ok(by['r-plan'].ship.startsWith('Ship the thing long body long body'), by['r-plan'].ship);
  assert.equal(by['r-plan'].ship.length, 300);
  assert.ok(by['r-plan'].ship.endsWith('…'));
  assert.deepEqual([by['r-blank'].plan, by['r-blank'].ship], [null, null]);
  assert.deepEqual([by['r-multi'].plan, by['r-multi'].ship], [null, 'first line second line']);
  assert.deepEqual([by['r-none'].plan, by['r-none'].ship], [null, null]);
  // rendered: plan: only with a PLAN.md, ship: only with a message, task: always
  const out = renderReport({ projects: 1, items: [by['r-plan'], by['r-none']], skipped: [], notes: [] }, reportDay('18/12/2026'), { teamBin: '/b/t.mjs' }).split('\n');
  assert.ok(out.includes(`   plan: ${by['r-plan'].plan}`) && out.includes(`   ship: ${by['r-plan'].ship}`));
  assert.equal(out.filter((l) => l.startsWith('   plan:')).length, 1);
  assert.equal(out.filter((l) => l.startsWith('   ship:')).length, 1);
  assert.equal(out.filter((l) => l.startsWith('   task:')).length, 2);
});

test('bodies and docs: a body on one line without trailers (≤ 200), docs added or changed and not deleted, once each, newest first; a commit that only deletes keeps its body', () => {
  const R = newRepo(path.join(BASE, 'bd-app'));
  commitFiles(R, '2026-12-10T10:00:00+07:00', 'initial', { files: { 'docs/old.md': 'old\n', 'docs/old_name.md': 'name\n', 'README.md': 'r\n' } });
  const full = (r = 'HEAD') => g(R, ['rev-parse', r]);
  commitFiles(R, '2026-12-18T09:00:00+07:00', 'Fix filter', {
    body: 'Cause: the filter missed emoji.\n\nFix: strip them first.\n\nCo-Authored-By: Bot <bot@example.com>\nSigned-off-by: Me <me@example.com>\nChange-Id: I123\nReviewed-by: Her <her@example.com>',
    files: { 'docs/fix_task.md': '# fix\n', 'src/filter.js': 'x\n' },
  });
  const c1 = full();
  commitFiles(R, '2026-12-18T10:00:00+07:00', 'Add notes', { files: { 'notes/Plan.MD': 'p\n', 'docs/guide.rst': 'g\n', 'README.markdown': 'm\n', 'assets/logo.png': 'png\n', 'src/readme.txt': 't\n' } });
  const c2 = full();
  commitFiles(R, '2026-12-18T11:00:00+07:00', 'Touch fix doc', { body: 'x'.repeat(300), files: { 'docs/fix_task.md': '# fix 2\n' } });
  const c3 = full();
  commitFiles(R, '2026-12-18T12:00:00+07:00', 'Remove old doc', { body: 'Dropped the old doc', rm: ['docs/old.md'] });
  const c4 = full();
  commitFiles(R, '2026-12-18T13:00:00+07:00', 'Rename a doc', { mv: [['docs/old_name.md', 'docs/new_name.md']] });
  const c5 = full();
  okIn(ENV, R, ['init']);
  const day = reportDay('18/12/2026');
  const r = collectReport([R], day, { git: gitRunner() });
  assert.deepEqual(r.notes, []);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.deepEqual([it.kind, it.branch, it.status], ['branch', 'main', 'Done']);
  assert.deepEqual(it.commits, ['Rename a doc', 'Remove old doc', 'Touch fix doc', 'Add notes', 'Fix filter']);
  const h = (c) => shortHash(R, c);
  assert.deepEqual(it.bodies, [
    { h: h(c4), text: 'Dropped the old doc' }, // a commit that only deletes keeps its body (`--diff-filter=d` would have dropped the whole commit)
    { h: h(c3), text: `${'x'.repeat(199)}…` }, // 200 characters at most, the last one is the ellipsis
    { h: h(c1), text: 'Cause: the filter missed emoji. Fix: strip them first.' }, // lines joined, blank lines and the 4 trailers dropped
  ]);
  assert.deepEqual(it.docs, [
    { h: h(c5), path: 'docs/new_name.md' }, // a rename: the new path
    { h: h(c3), path: 'docs/fix_task.md' }, // touched by two commits: once, with the newest one (the first commit's copy is not repeated)
    { h: h(c2), path: 'README.markdown' }, { h: h(c2), path: 'docs/guide.rst' }, { h: h(c2), path: 'notes/Plan.MD' }, // .md .markdown .rst, any case; not .png or .txt
  ]); // docs/old.md (deleted) and src/filter.js are not here
  assert.ok(!it.docs.some((d) => d.path === 'docs/old.md' || d.path === 'docs/old_name.md'));
  assert.ok(it.bodies.every((b) => !/Co-Authored-By|Signed-off-by|Change-Id|Reviewed-by/i.test(b.text) && b.text.length <= 200 && !b.text.includes('\n')));
  // rendered, with the repo line
  const out = renderReport(r, day, { teamBin: '/b/t.mjs' }).split('\n');
  const i = out.findIndex((l) => l.startsWith('L1 '));
  assert.deepEqual(out.slice(i, i + 6), [
    `L1 (App) [bd-app] Done · branch main · 5 commit(s) · base branch`, '   title: -',
    '   commits: Rename a doc | Remove old doc | Touch fix doc | Add notes | Fix filter',
    `   bodies: ${h(c4)} Dropped the old doc | ${h(c3)} ${'x'.repeat(199)}… | ${h(c1)} Cause: the filter missed emoji. Fix: strip them first.`,
    `   docs: ${h(c5)}:docs/new_name.md | ${h(c3)}:docs/fix_task.md | ${h(c2)}:README.markdown | ${h(c2)}:docs/guide.rst | ${h(c2)}:notes/Plan.MD`,
    `   repo: ${R}`,
  ]);
  // the one --no-walk log failing (bad object, old git): the line stays, only bodies and docs are empty, no note
  const failing = (args, cwd) => (args.some((a) => String(a).startsWith('--no-walk')) ? { ok: false, out: '', err: 'fatal: bad object' } : gitRunner()(args, cwd));
  const f = collectReport([R], day, { git: failing });
  assert.deepEqual(f.notes, []);
  assert.equal(f.items.length, 1);
  assert.deepEqual([f.items[0].commits.length, f.items[0].bodies, f.items[0].docs], [5, [], []]);
  const fo = renderReport(f, day, { teamBin: '/b/t.mjs' });
  assert.ok(!/^ {3}(bodies|docs|repo):/m.test(fo), fo);
});

test('report: the label is (App) [<name from the app config>]; report.name and report.category in .team/config.json win', () => {
  const T = mk('names');
  const IN = '2026-12-18T05:00:00Z';
  const k = teamProject(path.join(T, 'my-repo')); fs.mkdirSync(path.join(k, 'mobile-ci')); fs.writeFileSync(path.join(k, 'mobile-ci', 'mobile.config.sh'), 'APP_NAME="${APP_NAME:-MyApp}"\n');
  const c = teamProject(path.join(T, 'c-repo'), { report: { category: 'Tool', name: 'Chosen' } }); fs.mkdirSync(path.join(c, 'mobile-ci')); fs.writeFileSync(path.join(c, 'mobile-ci', 'mobile.config.sh'), 'APP_NAME="Ignored"\n');
  const p = teamProject(path.join(T, 'plain-folder')); fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ dependencies: { react: '1' } }));
  for (const [root, id] of [[k, 'r-k'], [c, 'r-c'], [p, 'r-p']]) writeRun(root, id, { task: `task of ${id}`, created: IN, ended: null, worktree: null });
  setRegistry(HOME, [k, c, p]);
  const lines = parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', 3, 0);
  assert.deepEqual(lines.filter((l) => /^L\d+ |^- /.test(l)), [
    'L1 (Tool) [Chosen] In Progress · run r-c', 'L2 (App) [MyApp] In Progress · run r-k', 'L3 (App) [plain-folder] In Progress · run r-p',
    '- (Tool) [Chosen] <L1 title> (Due date 18/12, In Progress)', '- (App) [MyApp] <L2 title> (Due date 18/12, In Progress)', '- (App) [plain-folder] <L3 title> (Due date 18/12, In Progress)',
  ]);
});

// worktrees that share one repository: one repo, `git worktree add` per app (apps/a, apps/b), a bare remote for pushed vs not pushed
const BODY_A = 'Cause: the filter missed emoji.\n\nFix: strip them first.\n\nCo-authored-by: Pair <pair@example.com>';
/**
 * R (the main checkout, on main, not registered unless a test says so), app-a on apps/a (APP_NAME "App A") and app-b on
 * apps/b ("App B"), the app config committed on the 10th. On the 18th: apps/a has 'Fix a one' (a body with a trailer, adds
 * docs/fix_task.md) and 'Fix a two'; main has 'Main work', merged --no-ff into both branches; app-a has one run whose branch
 * is cut from apps/a and carries 'Run work'. `bWork`: apps/b has a commit of its own ('Fix b one').
 */
function sharedRepo(tag, { bWork = false } = {}) {
  const top = mk(`shr-${tag}`);
  const R = newRepo(path.join(top, 'appsrepo'));
  commit(R, '2026-12-10T10:00:00+07:00', 'initial');
  const app = (dir, branch, name) => {
    const d = path.join(top, dir);
    g(R, ['worktree', 'add', '-q', '-b', branch, d, 'main']);
    commitFiles(d, '2026-12-10T11:00:00+07:00', `Add ${name} config`, { files: { 'mobile-ci/mobile.config.sh': `APP_NAME="\${APP_NAME:-${name}}"\n` } });
    return d;
  };
  const a = app('app-a', 'apps/a', 'App A'); const b = app('app-b', 'apps/b', 'App B');
  commitFiles(a, '2026-12-18T09:00:00+07:00', 'Fix a one', { body: BODY_A, files: { 'docs/fix_task.md': '# fix\n', 'src/a.js': 'a\n' } });
  const full1 = g(a, ['rev-parse', 'HEAD']);
  commit(a, '2026-12-18T10:00:00+07:00', 'Fix a two');
  commit(R, '2026-12-18T11:00:00+07:00', 'Main work');
  g(a, ['merge', '-q', '--no-ff', '-m', 'Merge main', 'main'], '2026-12-18T12:00:00+07:00');
  g(b, ['merge', '-q', '--no-ff', '-m', 'Merge main', 'main'], '2026-12-18T13:00:00+07:00');
  if (bWork) commit(b, '2026-12-18T15:00:00+07:00', 'Fix b one');
  okIn(ENV, a, ['init']); okIn(ENV, b, ['init']);
  const runId = '20261218-1000-a-run'; const runBranch = `team/${runId}`;
  const cut = g(a, ['rev-parse', 'HEAD']);
  const rw = path.join(a, '.team', 'worktrees', runId); // the run's own worktree, where `start` puts it
  g(R, ['worktree', 'add', '-q', '-b', runBranch, rw, 'apps/a']);
  commit(rw, '2026-12-18T14:00:00+07:00', 'Run work');
  writeRun(a, runId, { task: 'Polish the A screens', title: 'Polish A screens', created: '2026-12-18T01:00:00Z', ended: null, worktree: { branch: runBranch, base: 'apps/a', base_sha: cut, path: rw } });
  const bare = (name) => { const d = path.join(top, `${name}.git`); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', d], { env: BASE_ENV }); return d; };
  return { top, R, a, b, runId, runBranch, h1: () => shortHash(a, full1), bare };
}
/** The data lines (without the DRAFT) and the DRAFT lines of the report of the 18th over these project roots. */
function report18(roots) {
  setRegistry(HOME, roots);
  const all = parseReport(okIn(ENV, BASE, ['report', '--date', '18/12/2026']), '18/12/2026', '2026-12-18', roots.length, 0);
  const i = all.indexOf(DRAFT[0]);
  return { data: all.slice(0, i), draft: all.slice(i + 2) };
}
/** The two lines of App A: its run, and the commits of apps/a (n of them, newest first) with the push state. */
const appA = (f, { status, commits, push }) => [
  `L1 (App) [App A] In Progress · run ${f.runId}`, '   title: Polish A screens', '   task: Polish the A screens',
  `L2 (App) [App A] ${status} · branch apps/a · ${commits.length} commit(s) · base branch · ${push}`, '   title: -', `   commits: ${commits.join(' | ')}`,
  `   bodies: ${f.h1()} Cause: the filter missed emoji. Fix: strip them first.`, `   docs: ${f.h1()}:docs/fix_task.md`, `   repo: ${f.a}`,
];
/** The targets and the excluded refs of the branch logs (`log --no-merges … <ref> [^ref…] -- .`) a runner saw in `cwd`. */
function branchLogs(calls, cwd) {
  return calls.filter((c) => c.cwd === cwd && c.args[0] === 'log' && c.args.includes('--no-merges') && !c.args.includes('--first-parent')).map((c) => {
    const refs = c.args.slice(c.args.findIndex((x) => x.startsWith('--format=')) + 1, c.args.indexOf('--'));
    return { target: refs[0], excluded: refs.slice(1) };
  });
}

test('shared repository: apps/a shows once under [App A], nothing under [App B], main\'s commit nowhere; pushed → Done, a local-only commit → In Progress (DEC-G-045)', () => {
  const f = sharedRepo('push');
  const day = reportDay('18/12/2026');
  const draftOf = (rows) => rows.map((r, i) => `- (App) [App A] <L${i + 1} title> (Due date 18/12, ${r})`);

  // 1. no remote at all: nothing is pushed
  let r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'In Progress', commits: ['Fix a two', 'Fix a one'], push: 'not pushed to origin/apps/a' }));
  assert.deepEqual(r.draft, draftOf(['In Progress', 'In Progress']));
  assert.ok(!r.data.join('\n').match(/App B|Main work|Run work|appsrepo/), r.data.join('\n')); // B has no commit of its own; main's and the run's are not branch lines
  assert.deepEqual(report18([f.a]).data, r.data, 'registering only app-a changes nothing');
  assert.deepEqual(report18([f.b]).data, [], 'app-b alone: no commit of its own, no run');
  let calls = []; collectReport([f.a, f.b], day, { git: gitRunner(calls) });
  assert.deepEqual(branchLogs(calls, f.a).map((l) => l.target).sort(), ['refs/heads/apps/a', `refs/heads/${f.runBranch}`]); // its branch and its run's, never apps/b or main
  assert.ok(branchLogs(calls, f.a).every((l) => l.excluded.join(' ') === '^refs/heads/main'), 'the trunk is left out of each branch log');
  assert.deepEqual(branchLogs(calls, f.b).map((l) => l.target), ['refs/heads/apps/b']);

  // 2. a remote, everything of apps/a pushed
  const origin = f.bare('origin');
  g(f.R, ['remote', 'add', 'origin', origin]); g(f.R, ['push', '-q', 'origin', 'main']); g(f.R, ['remote', 'set-head', 'origin', 'main']); g(f.R, ['push', '-q', 'origin', 'apps/a']);
  r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'Done', commits: ['Fix a two', 'Fix a one'], push: 'pushed to origin/apps/a' }));
  assert.deepEqual(r.draft, draftOf(['In Progress', 'Done']));
  calls = []; collectReport([f.a, f.b], day, { git: gitRunner(calls) });
  assert.ok(branchLogs(calls, f.a).every((l) => l.excluded.join(' ') === '^refs/heads/main ^refs/remotes/origin/main'), 'local and remote trunk are both left out');

  // 3. one more commit, local only: In Progress again, and the line counts all three
  commit(f.a, '2026-12-18T15:00:00+07:00', 'Fix a three');
  r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'In Progress', commits: ['Fix a three', 'Fix a two', 'Fix a one'], push: 'not pushed to origin/apps/a' }));
  assert.deepEqual(r.draft, draftOf(['In Progress', 'In Progress']));

  // 4. pushed: Done
  g(f.R, ['push', '-q', 'origin', 'apps/a']);
  r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'Done', commits: ['Fix a three', 'Fix a two', 'Fix a one'], push: 'pushed to origin/apps/a' }));

  // 5. config git.remote names the remote the push rule looks at; git.base = the branch itself changes nothing
  const cfgFile = path.join(f.a, '.team', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, git: { ...cfg.git, remote: 'mirror', base: 'apps/a' } }));
  g(f.R, ['remote', 'add', 'mirror', f.bare('mirror')]);
  r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'In Progress', commits: ['Fix a three', 'Fix a two', 'Fix a one'], push: 'not pushed to mirror/apps/a' }), 'origin has it, the configured remote does not');
  g(f.R, ['push', '-q', 'mirror', 'apps/a']);
  r = report18([f.a, f.b]);
  assert.deepEqual(r.data, appA(f, { status: 'Done', commits: ['Fix a three', 'Fix a two', 'Fix a one'], push: 'pushed to mirror/apps/a' }));
});

test('shared repository: each app\'s commits under its own label only; main\'s checkout, if registered, owns main\'s commit; a branch no worktree stands on is not read', () => {
  const f = sharedRepo('own', { bWork: true });
  g(f.R, ['checkout', '-q', '-b', 'apps/c']); commit(f.R, '2026-12-18T16:00:00+07:00', 'C work'); g(f.R, ['checkout', '-q', 'main']); // an app branch with no worktree registered
  const aLines = appA(f, { status: 'In Progress', commits: ['Fix a two', 'Fix a one'], push: 'not pushed to origin/apps/a' });
  const bLines = ['L3 (App) [App B] In Progress · branch apps/b · 1 commit(s) · base branch · not pushed to origin/apps/b', '   title: -', '   commits: Fix b one'];
  let r = report18([f.a, f.b]);
  assert.deepEqual(r.data, [...aLines, ...bLines]);
  assert.deepEqual(r.draft, ['- (App) [App A] <L1 title> (Due date 18/12, In Progress)', '- (App) [App A] <L2 title> (Due date 18/12, In Progress)', '- (App) [App B] <L3 title> (Due date 18/12, In Progress)']);
  assert.ok(!r.data.join('\n').includes('C work') && !r.data.join('\n').includes('Main work'));
  // the main checkout registered too: its own commit once, under its own label; the apps' lines are as before
  okIn(ENV, f.R, ['init']);
  r = report18([f.R, f.a, f.b]);
  assert.deepEqual(r.data, [...aLines, ...bLines, 'L4 (App) [appsrepo] Done · branch main · 1 commit(s) · base branch', '   title: -', '   commits: Main work']);
  assert.equal(r.data.filter((l) => l.includes('Main work')).length, 1);
  assert.ok(!r.data.join('\n').includes('C work'), 'apps/c is checked out nowhere: not read');
  assert.deepEqual(r.draft.map((l) => l.replace(/<L\d+ title>/, '<t>')), [
    '- (App) [App A] <t> (Due date 18/12, In Progress)', '- (App) [App A] <t> (Due date 18/12, In Progress)', '- (App) [App B] <t> (Due date 18/12, In Progress)', '- (App) [appsrepo] <t> (Due date 18/12, Done)',
  ]);
});

test('shared repository: a worktree on a detached HEAD gets a NOTE and no branch line, its branch is not shown under another app; the other app is unaffected', () => {
  const f = sharedRepo('det', { bWork: true });
  g(f.b, ['checkout', '-q', '--detach']);
  const r = report18([f.a, f.b]);
  assert.deepEqual(r.data, [
    `NOTE ${f.b}: detached HEAD in a worktree that shares its repository: commits outside /team:lead runs are left out`,
    ...appA(f, { status: 'In Progress', commits: ['Fix a two', 'Fix a one'], push: 'not pushed to origin/apps/a' }),
  ]);
  assert.ok(!r.data.join('\n').includes('Fix b one'));
  assert.deepEqual(r.draft, ['- (App) [App A] <L1 title> (Due date 18/12, In Progress)', '- (App) [App A] <L2 title> (Due date 18/12, In Progress)']);
});

test('a repository with no other worktree keeps the old rules: every branch is read, merged = Done, and no push state is shown', () => {
  // fixture D (a remote, branches merged and unmerged) and A are the same shape; here the report data itself
  const r = collectReport([D], reportDay('18/12/2026'), { git: gitRunner() });
  assert.deepEqual(r.items.map((i) => [i.branch, i.status]).sort(), [['feature/wip', 'In Progress'], ['feature/y', 'In Progress'], ['feature/z', 'Done'], ['main', 'Done']]);
  assert.ok(r.items.every((i) => i.upstream === undefined && i.pushed === undefined), 'only a worktree that shares its repository gets the push rule');
  assert.ok(r.items.every((i) => Array.isArray(i.bodies) && Array.isArray(i.docs)));
});

test('docs whose names git C-quotes (non-ASCII, space, quote, backslash, tab) are listed as on disk; a deleted one is not, a rename gives the new name, and `git show "<rev>:<path>"` opens each one', () => {
  const R = newRepo(path.join(BASE, 'quoted-app'));
  commitFiles(R, '2026-12-10T10:00:00+07:00', 'initial', { files: { 'docs/xóa.md': 'x\n', 'docs/cũ.md': 'old name\n', 'README.md': 'r\n' } });
  const at = (hh) => `2026-12-18T${hh}:00:00+07:00`;
  const head = () => g(R, ['rev-parse', 'HEAD']);
  commitFiles(R, at('09'), 'Add Vietnamese docs', { files: { 'docs/sửa lỗi.md': '# one\n', 'docs/My notes.md': 'notes\n' } }); const c1 = head();
  commitFiles(R, at('10'), 'Add Korean doc', { files: { 'docs/한국어.md': 'k\n', 'src/bản.js': 'js\n' } }); const c2 = head();
  commitFiles(R, at('11'), 'Add odd names', { files: { 'docs/a\\b.md': 'bs\n', 'docs/say "hi".md': 'q\n', 'docs/tab\there.md': 't\n' } }); const c3 = head();
  commitFiles(R, at('12'), 'Delete a doc', { rm: ['docs/xóa.md'] });
  commitFiles(R, at('13'), 'Rename a doc', { mv: [['docs/cũ.md', 'docs/mới.md']] }); const c5 = head();
  commitFiles(R, at('14'), 'Edit the Vietnamese doc again', { files: { 'docs/sửa lỗi.md': '# two\n' } }); const c6 = head();
  commitFiles(R, at('15'), 'Add an upper-case doc', { files: { 'docs/Tài liệu.MD': 'u\n' } }); const c7 = head();
  commitFiles(R, at('16'), 'Add a non-doc', { files: { 'docs/ghi chú.txt': 'n\n' } });
  okIn(ENV, R, ['init']);
  // premise: git really quotes these names in the --name-status output the report reads (core.quotePath)
  assert.match(g(R, ['log', '-1', '--name-status', '--format=', c6]), /^M\t"docs\/s(\\[0-7]{3})+/m);
  assert.match(g(R, ['log', '-1', '--name-status', '--format=', c3]), /^A\t"docs\/say \\"hi\\"\.md"$/m);

  const day = reportDay('18/12/2026');
  const r = collectReport([R], day, { git: gitRunner() });
  assert.deepEqual(r.notes, []);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.commits.length, 8); // the 8 commits of the 18th (the initial one is the 10th)
  const h = (c) => shortHash(R, c);
  const want = [
    { h: h(c7), path: 'docs/Tài liệu.MD' }, // upper-case extension, non-ASCII name
    { h: h(c6), path: 'docs/sửa lỗi.md' }, // Vietnamese + a space; touched twice: once, with the newest commit
    { h: h(c5), path: 'docs/mới.md' }, // a rename of a non-ASCII name: the new one
    { h: h(c3), path: 'docs/a\\b.md' }, { h: h(c3), path: 'docs/say "hi".md' }, { h: h(c3), path: 'docs/tab\there.md' }, // backslash, quote, tab
    { h: h(c2), path: 'docs/한국어.md' }, // Korean
    { h: h(c1), path: 'docs/My notes.md' }, // a space only: git does not quote it
  ];
  assert.deepEqual(it.docs, want);
  // gone: the deleted doc, the old name of the renamed one, the .txt and the .js with non-ASCII names
  for (const p of ['docs/xóa.md', 'docs/cũ.md', 'docs/ghi chú.txt', 'src/bản.js']) assert.ok(!it.docs.some((d) => d.path === p), p);
  // as on disk: every name is exactly an entry of the folder (APFS looks names up without regard to Unicode form, so existsSync would not prove it)
  const onDisk = fs.readdirSync(path.join(R, 'docs'));
  for (const d of it.docs) assert.ok(onDisk.includes(path.basename(d.path)), `not on disk as written: ${JSON.stringify(d.path)}`);
  // the lead opens each doc with `git -C "<repo>" show "<rev>:<path>"` (SKILL.md §9)
  for (const d of it.docs) {
    const o = spawnSync('git', ['-C', R, 'show', `${d.h}:${d.path}`], { env: ENV, encoding: 'utf8' });
    assert.equal(o.status, 0, `git show ${d.h}:${d.path}\n${o.stderr}`);
    assert.ok(o.stdout.trim().length > 0, d.path);
  }
  const out = renderReport(r, day, { teamBin: '/b/t.mjs' }).split('\n');
  assert.ok(out.includes(`   docs: ${want.map((d) => `${d.h}:${d.path}`).join(' | ')}`), 'the docs: line carries the decoded names');
  assert.ok(out.includes(`   repo: ${R}`));
});

test('README cases of the push rule: a worktree on the trunk keeps the base rule; git.base = another branch → In Progress until merged into it; git.base = the trunk → merged commits leave the app line', () => {
  const setBase = (root, base) => {
    const file = path.join(root, '.team', 'config.json'); const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...c, git: { ...c.git, base } }));
  };
  const aWhere = (f, status, where) => [
    `L1 (App) [App A] In Progress · run ${f.runId}`, '   title: Polish A screens', '   task: Polish the A screens',
    `L2 (App) [App A] ${status} · branch apps/a · 2 commit(s) · ${where}`, '   title: -', '   commits: Fix a two | Fix a one',
    `   bodies: ${f.h1()} Cause: the filter missed emoji. Fix: strip them first.`, `   docs: ${f.h1()}:docs/fix_task.md`, `   repo: ${f.a}`,
  ];
  const runOnly = (f) => aWhere(f, '', '').slice(0, 3);

  // (a) the worktree stands on the trunk: the base rule (Done), also with a commit that was never pushed, and no push suffix
  const t = sharedRepo('trunk');
  const origin = t.bare('origin');
  g(t.R, ['remote', 'add', 'origin', origin]); g(t.R, ['push', '-q', 'origin', 'main']); g(t.R, ['remote', 'set-head', 'origin', 'main']); g(t.R, ['push', '-q', 'origin', 'apps/a']);
  commit(t.R, '2026-12-18T15:00:00+07:00', 'Main two'); // on main, local only
  okIn(ENV, t.R, ['init']);
  let r = report18([t.R, t.a]);
  assert.deepEqual(r.data, [
    ...appA(t, { status: 'Done', commits: ['Fix a two', 'Fix a one'], push: 'pushed to origin/apps/a' }),
    'L3 (App) [appsrepo] Done · branch main · 2 commit(s) · base branch', '   title: -', '   commits: Main two | Main work',
  ]);

  // (b) git.base = a branch that is not the trunk: the push rule is off; In Progress until apps/a is merged into it, then Done
  const d = sharedRepo('base-dev');
  g(d.R, ['branch', 'dev', 'main']);
  setBase(d.a, 'dev');
  assert.deepEqual(report18([d.a]).data, aWhere(d, 'In Progress', 'not merged into dev'));
  g(d.R, ['checkout', '-q', 'dev']); g(d.R, ['merge', '-q', '--no-ff', '-m', 'Merge apps/a', 'apps/a'], '2026-12-18T17:00:00+07:00'); g(d.R, ['checkout', '-q', 'main']);
  assert.deepEqual(report18([d.a]).data, aWhere(d, 'Done', 'merged into dev'));

  // (c) git.base = the trunk: In Progress until merged; once merged the commits leave the app's line (they show only on the trunk's checkout, if registered)
  const m = sharedRepo('base-main');
  setBase(m.a, 'main');
  assert.deepEqual(report18([m.a]).data, aWhere(m, 'In Progress', 'not merged into main'));
  g(m.R, ['merge', '-q', '--no-ff', '-m', 'Merge apps/a', 'apps/a'], '2026-12-18T17:00:00+07:00'); // R stands on main
  r = report18([m.a]);
  assert.deepEqual(r.data, runOnly(m), 'merged into the trunk: no branch line is left for the app');
  assert.deepEqual(r.draft, ['- (App) [App A] <L1 title> (Due date 18/12, In Progress)']);
  okIn(ENV, m.R, ['init']);
  r = report18([m.R, m.a]);
  assert.deepEqual(r.data, [
    ...runOnly(m),
    // the trunk now holds apps/a's app config (merged with the rest), so its checkout is labelled [App A] too: the name is read from the folder's own files
    'L2 (App) [App A] Done · branch main · 3 commit(s) · base branch', '   title: -', '   commits: Main work | Fix a two | Fix a one',
    `   bodies: ${m.h1()} Cause: the filter missed emoji. Fix: strip them first.`, `   docs: ${m.h1()}:docs/fix_task.md`, `   repo: ${m.R}`,
  ]);

  // (d) the trunk's checkout alone is not "shared" (no other registered project uses the repository): it reads every branch, as before
  const s = sharedRepo('solo');
  okIn(ENV, s.R, ['init']);
  const solo = report18([s.R]).data;
  assert.ok(solo.includes('L1 (App) [appsrepo] In Progress · branch apps/a · 2 commit(s) · not merged into main'), solo.join('\n'));
  assert.ok(solo.some((l) => /^L\d+ \(App\) \[appsrepo\] Done · branch main · 1 commit\(s\) · base branch$/.test(l)), solo.join('\n'));
  assert.ok(!solo.some((l) => /pushed to/.test(l)), 'no push rule outside a shared repository');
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
    `L1 (App) [ledger-tool] In Progress · run ${id}`, '   title: Export ledger as CSV', '   task: export the ledger as csv',
    ...DRAFT, `Daily Report ${dm}:`, `- (App) [ledger-tool] <L1 title> (Due date ${dm}, In Progress)`,
  ]);
  okIn(m.env, P, ['end']);
  o = okIn(m.env, m.home, ['report', '--date', t0]);
  assert.match(o, new RegExp(`L1 \\(App\\) \\[ledger-tool\\] Done · run ${id}\\n {3}title: Export ledger as CSV\\n {3}task: export the ledger as csv`));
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
test('SKILL.md §9 names every field `report` prints, and "Inprogress" is nowhere in the code, the playbook or the README (DEC-G-044)', () => {
  const md = SKILL_TEXT();
  const sec = md.slice(md.indexOf('## 9. Daily report'));
  const items = [
    { kind: 'run', category: 'App', name: 'A', root: '/r', status: 'In Progress', title: 't', start: 1, run: 'r1', task: 'x', pr: null, plan: '/r/PLAN.md', ship: 's' },
    { kind: 'branch', category: 'App', name: 'A', root: '/r', status: 'Done', title: null, start: 2, branch: 'apps/a', base: 'apps/a', merged: true, pushed: true, upstream: 'origin/apps/a', commits: ['c'], bodies: [{ h: 'abc1234', text: 'b' }], docs: [{ h: 'abc1234', path: 'd.md' }] },
  ];
  const out = renderReport({ projects: 1, items, skipped: [], notes: [] }, reportDay('18/12/2026'), { teamBin: '/b/t.mjs' }).split('\n');
  const fields = [...new Set(out.map((l) => /^ {3}([a-z]+): /.exec(l)?.[1]).filter(Boolean))].sort();
  assert.deepEqual(fields, ['bodies', 'commits', 'docs', 'plan', 'repo', 'ship', 'task', 'title']);
  for (const f of fields) assert.ok(sec.includes(`\`${f}:\``), `SKILL.md §9 never names \`${f}:\``);
  assert.ok(sec.includes('`<Ln title>`') && sec.includes('Due date'), 'SKILL.md §9 lost the placeholder or the Due date');
  assert.ok(sec.includes('In Progress'), 'SKILL.md §9 shows no In Progress line');
  const readme = fs.readFileSync(README, 'utf8');
  assert.match(readme, /\(App\) \[[^\]]+\] .*\(Due date \d\d\/\d\d, In Progress\)/);
  for (const [name, text] of [['report.mjs', fs.readFileSync(REPORT_SRC, 'utf8')], ['SKILL.md', md], ['README.md', readme]]) assert.doesNotMatch(text, /Inprogress/, `${name} still spells Inprogress`);
});
test('package.json runs this file with `npm test`', () => {
  const scripts = JSON.parse(fs.readFileSync(PKG, 'utf8')).scripts;
  assert.ok(scripts.test.includes('plugins/team/scripts/test/report.test.mjs'), 'add this file to scripts.test');
  for (const f of ['guard', 'team', 'hosts', 'worktree', 'graph']) assert.ok(scripts.test.includes(`plugins/team/scripts/test/${f}.test.mjs`), `${f}.test.mjs dropped from scripts.test`);
});

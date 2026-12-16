// Code graph for JS/TS projects, built by graphify (https://github.com/Graphify-Labs/graphify, installed by the
// user, never bundled). Workers ask it where something lives instead of searching the whole tree (DEC-G-040).
// The project graph is built once, at `init`, and kept (.team/state/graph/project); after that only changed files are
// read again. A run works in its own worktree, so it gets a copy brought up to date with its own code
// (.team/state/graph/<run>): parallel runs never answer from each other's code. Never in the project's tree or a PR.
// Only the local parser runs (`graphify update`): no model, no key, nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { teamDir, exists, isDir, readJSON, writeJSON, nowIso } from './common.mjs';
import { onPath } from './hosts.mjs';

// Stacks whose graph is complete enough to trust as a map. Measured 2026-12 (graphify 0.9.120 and 0.9.130): of the
// files that import a hand-written JS/TS symbol the graph finds ~99%; of the files that use a Dart class, 15-23%.
// Measure again before adding a stack.
export const GRAPH_STACKS = ['js'];
export const GRAPH_INSTALL = 'uv tool install graphifyy   (or: pipx install graphifyy)';
const BUILD_TIMEOUT_MS = 100000; // under the 2-minute default of an agent's shell tool
// An update drops a few import edges of the files it re-reads (measured: 82 of 22,755 after ~100 edited files), so a
// graph that is kept is read again in full once a week, in place.
const FULL_EVERY_MS = 7 * 24 * 3600 * 1000;

const graphBin = () => process.env.TEAM_GRAPHIFY_BIN || 'graphify';
export const graphDir = (root, runId) => path.join(teamDir(root), 'state', 'graph', runId);
export const projectGraphDir = (root) => graphDir(root, 'project');
export const hasGraph = (dir) => exists(path.join(dir, 'graph.json'));

export function graphConfigProblem(g) {
  return g == null || g === 'auto' || g === false ? null : `graph must be "auto" (JS/TS projects with graphify installed) or false (got ${JSON.stringify(g)})`;
}
/** Can this project use the graph? → { on } | { on: false, why, missing? } */
export function graphStatus(cfg, stack) {
  if (!GRAPH_STACKS.includes(stack?.name)) return { on: false, why: `only for JS/TS projects (this one: ${stack?.name || 'unknown'})` };
  if (cfg.graph === false) return { on: false, why: 'switched off in .team/config.json (graph: false)' };
  if (!onPath(graphBin())) return { on: false, missing: true, why: 'graphify is not installed on this machine' };
  return { on: true };
}

function graphify(args, cwd, dir, timeout) {
  const env = {
    ...process.env,
    GRAPHIFY_OUT: dir,
    GRAPHIFY_VIZ_NODE_LIMIT: '0', // no graph.html
    GRAPHIFY_NO_TIPS: '1',
    GRAPHIFY_NO_AUTO_REFRESH: '1', // else a newer graphify rewrites the user's own skill files in ~/.claude
  };
  const r = spawnSync(graphBin(), args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), error: r.error };
}

/**
 * Bring a graph up to date with the code, uncommitted changes included. ~10 s the first time, under 1 s when
 * nothing changed; graphify locks the folder, so parallel workers may call it together.
 * → { ok, seconds, size?, problem? }
 */
function updateGraph(dir, codeRoot, full = false) {
  const t0 = Date.now();
  fs.mkdirSync(dir, { recursive: true });
  const r = graphify(['update', '.', ...(full ? ['--force'] : [])], codeRoot, dir, BUILD_TIMEOUT_MS);
  const seconds = Math.round((Date.now() - t0) / 1000);
  if (r.code === 0 && hasGraph(dir)) return { ok: true, seconds, size: /Rebuilt: (\d+ nodes, \d+ edges)/.exec(r.out)?.[1] || null };
  const last = `${r.err}\n${r.out}`.split('\n').filter((l) => l.trim() && !/^\s*warning:/i.test(l)).pop();
  return { ok: false, seconds, problem: r.error?.code === 'ETIMEDOUT' ? `not finished after ${BUILD_TIMEOUT_MS / 1000}s` : (r.error?.message || last || `exit ${r.code}`).trim().slice(0, 200) };
}

/** The project's own graph, of the main checkout: built the first time, refreshed after that, never deleted. */
export function updateProjectGraph(root) {
  const dir = projectGraphDir(root);
  const markFile = path.join(dir, 'team.json'); // { root, full_at }
  const mark = readJSON(markFile, {}) || {};
  if (mark.root && mark.root !== root) fs.rmSync(dir, { recursive: true, force: true }); // the repo moved: its paths are wrong
  const full = mark.root !== root || !(Date.now() - Date.parse(mark.full_at) < FULL_EVERY_MS);
  const u = updateGraph(dir, root, full);
  if (u.ok && full) writeJSON(markFile, { root, full_at: nowIso() });
  return u;
}
/** A run's graph: the project's one copied at first use, then kept up to date with the run's worktree. */
export function updateRunGraph(root, runId, codeRoot) {
  const dir = graphDir(root, runId);
  const from = projectGraphDir(root);
  if (!hasGraph(dir) && hasGraph(from)) {
    const tmp = `${dir}.${process.pid}.tmp`; // copied aside, then renamed: parallel workers never copy over a graph in use
    fs.mkdirSync(tmp, { recursive: true });
    // the manifest first: graphify writes it last, so the copied graph is never older than the manifest says
    if (exists(path.join(from, 'manifest.json'))) fs.copyFileSync(path.join(from, 'manifest.json'), path.join(tmp, 'manifest.json'));
    const skip = new Set(['manifest.json', 'team.json', '.rebuild.lock', '.graphify_root']);
    fs.cpSync(from, tmp, { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: (src) => !skip.has(path.basename(src)) });
    // graphify finds deleted files relative to this folder: left at the main checkout, they would stay in the graph
    fs.writeFileSync(path.join(tmp, '.graphify_root'), fs.realpathSync(codeRoot));
    try { fs.renameSync(tmp, dir); } catch { fs.rmSync(tmp, { recursive: true, force: true }); } // another worker was first
  }
  return updateGraph(dir, codeRoot);
}
/** Which graph answers for a run (its worktree's), or for the project when there is no run or no worktree. */
export function graphFor(root, st) {
  const wt = st && !st.ended && st.worktree?.path && isDir(st.worktree.path) ? st.worktree.path : null;
  return wt ? { dir: graphDir(root, st.id), codeRoot: wt, update: () => updateRunGraph(root, st.id, wt) }
    : { dir: projectGraphDir(root), codeRoot: root, update: () => updateProjectGraph(root) };
}

/** Ask a built graph. → { ok, text }: ok is false only when graphify itself failed (no match and ambiguous are answers). */
export function askGraph(dir, codeRoot, args) {
  const r = graphify([...args, '--graph', path.join(dir, 'graph.json')], codeRoot, dir, 60000);
  if (r.code === 0) return { ok: true, text: r.out };
  const text = [r.out, r.err].filter(Boolean).join('\n');
  if (r.code === 3) return { ok: true, text }; // ambiguous name: the candidates are listed
  if (r.code === 4) return { ok: true, text: `${text}\n(not in the graph: it may still exist in the code; grep for it)` };
  return { ok: false, text: (r.error?.message || text || `exit ${r.code}`).slice(0, 400) };
}

/** Lines `onboard` adds to the Stack section of the roles that explore code. */
export function graphGuidance(role, teamBin) {
  if (!['architect', 'dev', 'reviewer'].includes(role)) return [];
  return [
    `Code graph of this run's code, always current. To find where something lives, ask it before searching: \`node "${teamBin}" graph query "<English words or identifiers>"\` (≤2k tokens, gives file + line), `
      + '`graph explain "<Name>"` (one symbol and its neighbours), `graph affected "<Name>"` (what uses it). Put several questions in one Bash call, then open only the lines you need.',
    'The graph is a map, not evidence: it follows imports and calls, and misses strings, dynamic keys, CSS, config and some generated code. Cite `file:line` you have read (§6), and `grep -rnw` the name before you claim "all callers" or change something shared.',
  ];
}

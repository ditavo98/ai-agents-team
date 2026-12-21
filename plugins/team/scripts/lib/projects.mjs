// Machine-wide registry of the projects that use the team (DEC-G-041): ~/.ai-agents-team/projects.json, written by
// `init` and `start`, filled once for older projects by `projects scan`. The Daily Report reads it to find every
// project on this machine. A project is a folder with .team/config.json. Registering never fails init/start: an
// unwritable home or a broken projects.json only makes registerProject return false. A broken file is never
// overwritten (the user fixes or deletes it; `projects list` says so).
import fs from 'node:fs';
import path from 'node:path';
import { home, userDir, teamDir, readJSON, writeJSON, exists, nowIso, REGENERABLE } from './common.mjs';

export const projectsFile = () => path.join(userDir(), 'projects.json');
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
/** Is `dir` a project of the team (has .team/config.json)? */
export const isProject = (dir) => exists(path.join(teamDir(dir), 'config.json'));

function load() {
  const f = projectsFile();
  if (!exists(f)) return [];
  const data = readJSON(f);
  if (!Array.isArray(data?.projects)) throw new Error(`${f} is not a valid registry ({ "projects": [ … ] }): fix or delete it`);
  return data.projects.filter((p) => p && typeof p.root === 'string' && p.root);
}
/** Why the registry cannot be read, or null. */
export function registryProblem() {
  try { load(); return null; } catch (e) { return e.message; }
}
/** Registered projects → [{ root, added, via }] (empty when the registry is missing or broken). */
export function listProjects() {
  try { return load().map((p) => ({ root: p.root, added: p.added || null, via: p.via || null })); } catch { return []; }
}
/** Add a project (stored by its real path). true = newly added; false = already there, or the registry could not be written. Never throws. */
export function registerProject(root, via) {
  try {
    const r = real(root);
    const list = load();
    if (list.some((p) => p.root === r)) return false;
    list.push({ root: r, added: nowIso(), via });
    writeJSON(projectsFile(), { projects: list });
    return true;
  } catch { return false; }
}
/** Remove a project (its path as given, or its real path while it still exists). true = removed. Throws when the registry is broken or unwritable. */
export function forgetProject(root) {
  const keys = new Set([path.resolve(root), real(root)]);
  const list = load();
  const keep = list.filter((p) => !keys.has(p.root));
  if (keep.length === list.length) return false;
  writeJSON(projectsFile(), { projects: keep });
  return true;
}
/**
 * Find projects under `dirs`, up to `depth` folder levels down, and register the new ones. Follows real folders only
 * (no symlinks); skips hidden folders, rebuildable ones (node_modules, build, …), Library, unreadable ones, and the
 * home folder itself as a project; never looks inside a project (its .team/worktrees/ hold copies of it).
 * → { found: [root], added: [root] }
 */
export function scanProjects(dirs, { depth = 4 } = {}) {
  const homes = new Set([home(), real(home())]);
  const found = [];
  const walk = (dir, left) => {
    if (!homes.has(dir) && isProject(dir)) { found.push(dir); return; }
    if (left <= 0) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || REGENERABLE.has(e.name) || e.name === 'Library') continue;
      walk(path.join(dir, e.name), left - 1);
    }
  };
  for (const d of dirs) walk(real(d), depth);
  const uniq = [...new Set(found)];
  return { found: uniq, added: uniq.filter((r) => registerProject(r, 'scan')) };
}

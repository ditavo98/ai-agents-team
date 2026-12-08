// Stack profiles. `init` (and `detect`) reads the repo and works out which stack it is (Flutter, JS, …);
// the profile then supplies the config defaults (commands, generated files to protect, secret files,
// test lanes, notes) and the stack-specific instructions every role gets from `onboard`.
// One place per stack: the core (CONTRACT, roles, guard) stays the same for every project.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, readJSON, readText, exists, isDir } from './common.mjs';

export const STACKS = ['flutter', 'js', 'rust', 'python', 'other'];

// ---------------------------------------------------------------- small helpers
const SKIP_DIRS = new Set(['node_modules', 'build', 'dist', 'Pods', 'DerivedData', 'packages', 'example', 'ios', 'android',
  'macos', 'windows', 'linux', 'web', 'target', 'vendor', 'coverage']);
const join = (dir, rel) => (dir ? `${dir}/${rel}` : rel);
function listDir(abs) { try { return fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; } }
const isFlutterPubspec = (text) => /^\s+sdk:\s*flutter\s*$/m.test(text);
/** Top-level keys of one pubspec section (dependencies, dev_dependencies, …). */
export function pubspecSection(text, section) {
  const names = new Set();
  let inSec = false; let indent = null;
  for (const line of String(text).split('\n')) {
    if (/^\s*(#|$)/.test(line)) continue;
    const top = /^([A-Za-z_][\w-]*)\s*:/.exec(line);
    if (top) { inSec = top[1] === section; indent = null; continue; }
    if (!inSec) continue;
    const m = /^(\s+)([A-Za-z_]\w*)\s*:/.exec(line);
    if (!m) continue;
    if (indent === null) indent = m[1];
    if (m[1] === indent) names.add(m[2]);
  }
  return names;
}
const PUBSPEC_DEP_SECTIONS = ['dependencies', 'dev_dependencies', 'dependency_overrides'];
export function pubspecDeps(text) {
  const all = new Set();
  for (const s of PUBSPEC_DEP_SECTIONS) for (const n of pubspecSection(text, s)) all.add(n);
  all.delete('flutter'); all.delete('flutter_test'); all.delete('flutter_localizations'); all.delete('integration_test');
  return all;
}
export function packageJsonDeps(text) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  const all = new Set();
  for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys(j?.[k] || {})) all.add(n);
  return all;
}

/** Android productFlavors names from build.gradle(.kts): `dev { … }` or `create("dev") { … }`. */
export function gradleFlavors(text) {
  const src = String(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const m = /productFlavors\s*\{/.exec(src);
  if (!m) return [];
  const names = [];
  let depth = 1;
  let seg = '';
  for (let i = m.index + m[0].length; i < src.length && depth > 0; i++) {
    const c = src[i];
    if (c === '{') {
      if (depth === 1) {
        const n = /(?:create|register|maybeCreate)\(\s*["']([\w-]+)["']\s*\)\s*$/.exec(seg.trim())?.[1] || /([\w-]+)\s*$/.exec(seg.trim())?.[1];
        if (n && !['all', 'configureEach'].includes(n)) names.push(n);
      }
      depth++; seg = '';
    } else if (c === '}') { depth--; seg = ''; } else seg += c;
  }
  return [...new Set(names)];
}

// ---------------------------------------------------------------- detection
function findFlutterApps(root) {
  const apps = [];
  const visit = (dir, depth) => {
    for (const e of listDir(path.join(root, dir))) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const rel = join(dir, e.name);
      const pub = readText(path.join(root, rel, 'pubspec.yaml'));
      if (pub && isFlutterPubspec(pub) && listDir(path.join(root, rel, 'lib')).some((f) => /^main.*\.dart$/.test(f.name))) apps.push(rel);
      else if (depth < 2) visit(rel, depth + 1);
    }
  };
  visit('', 1);
  return apps.sort();
}
const LIBS = {
  state: [['flutter_riverpod', 'riverpod'], ['hooks_riverpod', 'riverpod'], ['riverpod', 'riverpod'], ['flutter_bloc', 'bloc'], ['bloc', 'bloc'],
    ['provider', 'provider'], ['get', 'getx'], ['mobx', 'mobx'], ['signals', 'signals']],
  routing: [['go_router', 'go_router'], ['auto_route', 'auto_route'], ['beamer', 'beamer']],
  di: [['injectable', 'get_it + injectable'], ['get_it', 'get_it']],
};

/**
 * What stack is this repo? Root markers win (pubspec with the Flutter SDK, package.json, Cargo, Python);
 * otherwise a Flutter app up to two folders down. Returns { name, dir, …stack facts }.
 */
export function detectStack(root) {
  const rootPub = readText(path.join(root, 'pubspec.yaml'));
  let dir = null; let others = [];
  if (rootPub && isFlutterPubspec(rootPub)) dir = '';
  else if (exists(path.join(root, 'package.json'))) return jsStack(root);
  else if (exists(path.join(root, 'Cargo.toml'))) return { name: 'rust', dir: '' };
  else if (exists(path.join(root, 'pyproject.toml')) || exists(path.join(root, 'requirements.txt'))) return { name: 'python', dir: '' };
  else {
    const apps = findFlutterApps(root);
    if (!apps.length) return { name: 'other', dir: '' };
    [dir, ...others] = apps;
  }
  const app = path.join(root, dir);
  const pub = readText(path.join(app, 'pubspec.yaml'));
  const deps = pubspecDeps(pub);
  const fvm = ['.fvmrc', '.fvm/fvm_config.json'].some((f) => exists(path.join(app, f)) || exists(path.join(root, f)));
  const gradle = readText(path.join(app, 'android/app/build.gradle')) || readText(path.join(app, 'android/app/build.gradle.kts'));
  const flavors = gradleFlavors(gradle);
  const targets = Object.fromEntries(flavors.filter((f) => exists(path.join(app, `lib/main_${f}.dart`))).map((f) => [f, `lib/main_${f}.dart`]));
  const l10n = [];
  if (exists(path.join(app, 'l10n.yaml'))) l10n.push('gen-l10n');
  if (/^flutter_intl\s*:/m.test(pub)) l10n.push('intl_utils');
  if (deps.has('easy_localization')) l10n.push('easy_localization');
  const libs = {};
  for (const [k, list] of Object.entries(LIBS)) { const hit = list.find(([pkg]) => deps.has(pkg)); if (hit) libs[k] = hit[1]; }
  return {
    name: 'flutter', dir, fvm, flavors, targets, codegen: deps.has('build_runner') ? 'build_runner' : null, l10n, libs,
    lock: exists(path.join(app, 'pubspec.lock')), ...(others.length ? { other_apps: others } : {}),
  };
}
function jsStack(root) {
  const pkg = readJSON(path.join(root, 'package.json'), {}) || {};
  const pm = exists(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' : exists(path.join(root, 'yarn.lock')) ? 'yarn'
    : exists(path.join(root, 'bun.lockb')) || exists(path.join(root, 'bun.lock')) ? 'bun' : 'npm';
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const frameworks = [['next', 'next'], ['nuxt', 'nuxt'], ['@sveltejs/kit', 'sveltekit'], ['react', 'react'], ['vue', 'vue'], ['svelte', 'svelte'],
    ['@angular/core', 'angular'], ['vite', 'vite'], ['@capacitor/core', 'capacitor'], ['electron', 'electron'], ['react-native', 'react-native'],
    ['expo', 'expo'], ['express', 'express'], ['@nestjs/core', 'nestjs']].filter(([d]) => deps[d]).map(([, n]) => n);
  return { name: 'js', dir: '', pm, ts: !!deps.typescript || exists(path.join(root, 'tsconfig.json')), frameworks };
}

/** Command prefix for a Flutter app: `cd <dir> && ` when it lives in a subfolder, `fvm ` when pinned. */
export function flutterPrefix(st) { return `${st.dir ? `cd ${st.dir} && ` : ''}${st.fvm ? 'fvm ' : ''}`; }

// ---------------------------------------------------------------- config defaults per stack
/** Config values `init` writes for the detected stack: { commands, protected_paths, secret_globs, lanes, notes, evidence }. */
export function stackDefaults(root, st) {
  if (st.name === 'flutter') return flutterDefaults(root, st);
  const commands = { ...DEFAULT_CONFIG.commands };
  if (st.name === 'js') {
    const pkg = readJSON(path.join(root, 'package.json'), {}) || {};
    const run = (s) => (st.pm === 'npm' ? `npm run ${s}` : `${st.pm} ${s}`);
    commands.install = st.pm === 'npm' ? 'npm ci' : st.pm === 'yarn' ? 'yarn install --frozen-lockfile' : `${st.pm} install --frozen-lockfile`;
    const sc = pkg.scripts || {};
    for (const [key, names] of Object.entries({ dev: ['dev', 'start'], build: ['build'], test: ['test', 'test:unit'], lint: ['lint'], typecheck: ['typecheck', 'type-check', 'tsc'] })) {
      const n = names.find((x) => sc[x]); if (n) commands[key] = n === 'test' && st.pm === 'npm' ? 'npm test' : run(n);
    }
    const notes = `JS/${st.ts ? 'TypeScript' : 'JavaScript'} (${st.pm})${st.frameworks.length ? `: ${st.frameworks.join(', ')}` : ''}.`;
    return { commands, protected_paths: [], secret_globs: [], lanes: {}, notes, evidence: [] };
  }
  if (st.name === 'rust') Object.assign(commands, { build: 'cargo build', test: 'cargo test', lint: 'cargo clippy' });
  if (st.name === 'python') Object.assign(commands, { test: 'pytest' });
  return { commands, protected_paths: [], secret_globs: [], lanes: {}, notes: '', evidence: [] };
}

const GEN_HEADER = /GENERATED CODE - DO NOT MODIFY BY HAND|\bDO NOT EDIT\b|File generated by FlutterFire CLI|@generated\b/i;
const doubleExt = (rel) => /\.([a-z_]+)\.dart$/.exec(rel)?.[1] || null;
/** Dart files whose header says they are generated, plus the hand-written files sharing a double extension (x.config.dart). */
function scanGenerated(app, limit = 8000) {
  const hits = [];
  const plainExt = new Map(); // ext → hand-written files with that double extension
  let n = 0;
  const walk = (rel) => {
    for (const e of listDir(path.join(app, rel))) {
      if (n > limit) return;
      const r = join(rel, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.')) walk(r); continue; }
      if (!e.name.endsWith('.dart')) continue;
      n++;
      let head = '';
      try { const fd = fs.openSync(path.join(app, r), 'r'); const b = Buffer.alloc(600); const k = fs.readSync(fd, b, 0, 600, 0); fs.closeSync(fd); head = b.slice(0, k).toString('utf8'); } catch { continue; }
      if (GEN_HEADER.test(head)) hits.push({ rel: r, head });
      else if (doubleExt(r)) plainExt.set(doubleExt(r), [...(plainExt.get(doubleExt(r)) || []), r]);
    }
  };
  for (const top of ['lib', 'test', 'integration_test']) walk(top);
  return { hits, plainExt };
}
function yamlValue(text, key) { return new RegExp(`^${key}:\\s*["']?([^"'#\\n]+?)["']?\\s*(#.*)?$`, 'm').exec(text)?.[1]?.trim() || null; }

function flutterDefaults(root, st) {
  const app = path.join(root, st.dir);
  const pre = flutterPrefix(st);
  const evidence = [];
  const flavor = st.flavors[0];
  const target = flavor && st.targets[flavor] ? ` -t ${st.targets[flavor]}` : '';
  const commands = {
    ...DEFAULT_CONFIG.commands,
    install: `${pre}flutter pub get${st.lock ? ' --enforce-lockfile' : ''}`,
    test: `${pre}flutter test`,
    lint: `${pre}flutter analyze`,
    build: `${pre}flutter build apk --debug${flavor ? ` --flavor ${flavor}${target}` : ''}`,
    ...(st.codegen ? { codegen: `${pre}dart run build_runner build --delete-conflicting-outputs` } : {}),
  };
  // generated code: group what the headers say into globs, each with the way to regenerate it
  const protectedPaths = [];
  const groups = new Map();
  const { hits, plainExt } = scanGenerated(app);
  for (const h of hits) {
    // a double extension becomes a glob only when no hand-written file shares it (else: the exact file)
    const double = doubleExt(h.rel) && !plainExt.has(doubleExt(h.rel)) ? doubleExt(h.rel) : null;
    let key; let entry;
    if (/^lib\/generated\//.test(h.rel)) {
      key = 'lib/generated';
      entry = {
        glob: join(st.dir, 'lib/generated/**'), why: 'generated localization code (flutter_intl / intl_utils)',
        fix_via: `edit the .arb files, then ${pre}dart run intl_utils:generate (or the IDE Flutter Intl plugin)`,
      };
    } else if (/File generated by FlutterFire CLI/.test(h.head)) {
      key = h.rel;
      entry = { glob: join(st.dir, h.rel), why: 'written by flutterfire configure', fix_via: 'flutterfire configure (outward: registers apps in the Firebase console, needs the user\'s yes)' };
    } else if (double) {
      key = `*.${double}.dart`;
      entry = {
        glob: join(st.dir, `**/*.${double}.dart`), why: `${st.codegen || 'codegen'} output`,
        fix_via: st.codegen ? `change the annotated source, then ${commands.codegen}` : 'change the source, then regenerate with the tool named in the file header',
      };
    } else {
      key = h.rel;
      entry = { glob: join(st.dir, h.rel), why: 'generated file (header says do not edit)', fix_via: 'regenerate with the tool named in the file header' };
    }
    const g = groups.get(key) || { ...entry, count: 0, header: h.head.split('\n').find((l) => GEN_HEADER.test(l))?.trim().slice(0, 70) };
    g.count++;
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    protectedPaths.push({ glob: g.glob, why: `${g.why} (${g.count} file${g.count > 1 ? 's' : ''}, header "${g.header}")`, fix_via: g.fix_via });
  }
  // gen-l10n output, when it is written into the repo (not the synthetic package)
  const l10nYaml = readText(path.join(app, 'l10n.yaml'));
  if (l10nYaml) {
    const arbDir = yamlValue(l10nYaml, 'arb-dir') || 'lib/l10n';
    const outDir = yamlValue(l10nYaml, 'output-dir') || arbDir;
    const stem = path.basename(yamlValue(l10nYaml, 'output-localization-file') || 'app_localizations.dart', '.dart');
    if (exists(path.join(app, outDir, `${stem}.dart`))) {
      protectedPaths.push({ glob: join(st.dir, `${outDir}/${stem}*.dart`), why: 'flutter gen-l10n output (l10n.yaml)', fix_via: `edit ${join(st.dir, arbDir)}/*.arb, then ${pre}flutter gen-l10n` });
    }
  }
  if (protectedPaths.length) evidence.push(`protected: ${protectedPaths.length} generated-code group(s) found by file header`);
  // secrets beyond the built-in list (.env*, key.properties, *.jks, …): dart-define files
  const secret = new Set();
  const refs = [];
  const scanFiles = ['.vscode/launch.json', 'Makefile', 'justfile', 'codemagic.yaml', 'melos.yaml', 'package.json'];
  for (const base of new Set(['', st.dir])) {
    for (const f of scanFiles) refs.push([base, readText(path.join(root, base, f))]);
    for (const d of ['scripts', '.github/workflows', '']) {
      for (const e of listDir(path.join(root, base, d))) if (e.isFile() && /\.(sh|ya?ml|mk)$/.test(e.name)) refs.push([base, readText(path.join(root, base, d, e.name))]);
    }
  }
  for (const [base, text] of refs) {
    for (const m of String(text).matchAll(/--dart-define-from-file[= ]["']?([^\s"',\]]+)/g)) {
      const p = m[1].replace(/\$\{[^}]*\}|\$[A-Za-z_]\w*/g, '*').replace(/^\.\//, '');
      if (path.isAbsolute(p) || p.startsWith('..')) continue;
      // relative to the file that names it, the app dir, or the root: the first whose folder exists
      const cands = [...new Set([join(base, p), join(st.dir, p), p])];
      secret.add(cands.find((c) => isDir(path.join(root, path.dirname(c)))) || cands[0]);
    }
  }
  for (const d of ['dart_defines', 'dart-defines', 'env', 'envs', 'config/env']) {
    const rel = join(st.dir, d);
    if (listDir(path.join(root, rel)).some((e) => e.isFile() && /\.(json|env|ya?ml)$/.test(e.name))) secret.add(`${rel}/**`);
  }
  if (secret.size) evidence.push(`secret_globs: dart-define/env files ${[...secret].join(', ')}`);
  const lanes = { qa: ['**/test/**', '**/integration_test/**', '**/test_driver/**', '**/*_test.dart'] };
  const libs = Object.entries(st.libs || {}).map(([k, v]) => `${k}: ${v}`);
  const notes = [
    `Flutter app${st.dir ? ` in ${st.dir}/ (flutter/dart commands run from there)` : ''}${st.fvm ? '; pinned with fvm: always `fvm flutter …` / `fvm dart …`' : ''}.`,
    st.flavors.length ? `Flavors: ${st.flavors.join(', ')}: builds need --flavor <name>${Object.keys(st.targets).length ? ' -t lib/main_<flavor>.dart' : ''}.` : '',
    [...libs, st.codegen ? 'codegen: build_runner' : '', st.l10n.length ? `l10n: ${st.l10n.join(' + ')}` : ''].filter(Boolean).join(' · '),
    st.other_apps ? `Other Flutter apps in this repo: ${st.other_apps.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  return { commands, protected_paths: protectedPaths, secret_globs: [...secret], lanes, notes, evidence };
}

/** One line for brief/init: "flutter (app in baive/, fvm, flavors user|manager)". */
export function stackLine(st) {
  if (!st) return 'unknown';
  const bits = [];
  if (st.name === 'flutter') {
    if (st.dir) bits.push(`app in ${st.dir}/`);
    if (st.fvm) bits.push('fvm');
    if (st.flavors?.length) bits.push(`flavors ${st.flavors.join('|')}`);
    if (st.codegen) bits.push(st.codegen);
    if (st.libs?.state) bits.push(st.libs.state);
  }
  if (st.name === 'js') bits.push(st.pm, ...(st.frameworks || []));
  return `${st.name}${bits.filter(Boolean).length ? ` (${bits.filter(Boolean).join(', ')})` : ''}`;
}

// ---------------------------------------------------------------- what each role is told, per stack
// Printed by `onboard` after the project config. Every worker pays for this text on every turn: keep it short.
export function stackGuidance(st, role, cfg) {
  if (st?.name === 'flutter') return flutterGuidance(st, role, cfg);
  if (st?.name === 'js') return jsGuidance(st, role, cfg);
  return [];
}

function flutterGuidance(st, role, cfg) {
  const pre = flutterPrefix(st);
  const out = st.dir ? `${st.dir}/` : ''; // build outputs, seen from ROOT
  const c = cfg.commands || {};
  const codegen = c.codegen || (st.codegen ? `${pre}dart run build_runner build --delete-conflicting-outputs` : null);
  const libs = Object.entries(st.libs || {}).map(([k, v]) => `${k} ${v}`).join(', ');
  const l10nRegen = (st.l10n || []).map((k) => ({
    'gen-l10n': `\`${pre}flutter gen-l10n\` for the .arb files of l10n.yaml`,
    intl_utils: `\`${pre}dart run intl_utils:generate\` (or the IDE Flutter Intl plugin) for flutter_intl / lib/generated`,
    easy_localization: 'easy_localization: the JSON/CSV files under assets, no codegen unless the project runs `easy_localization:generate`',
  }[k])).filter(Boolean).join('; ');
  const fl = st.flavors?.length ? ` --flavor <${st.flavors.join('|')}>${Object.keys(st.targets || {}).length ? ' -t lib/main_<flavor>.dart' : ''}` : '';
  const head = `Flutter${st.dir ? `, app in \`${st.dir}/\` (run flutter/dart from there)` : ''}${st.fvm ? ', pinned with fvm (always `fvm flutter`/`fvm dart`)' : ''}${libs ? `; ${libs}` : ''}.`;
  const genRule = `Generated code (\`*.g.dart\`, \`*.freezed.dart\`, \`*.mocks.dart\`, l10n output…) is never hand-edited (G4).${codegen ? ` After changing a class with \`@freezed\`, \`@JsonSerializable\`, \`@riverpod\`, \`@RoutePage\`, \`@injectable\` or a \`part '….g.dart'\`, run \`${codegen}\`.` : ''}`;
  const L = {
    dev: [
      `Follow the patterns already in the app${libs ? ` (${libs})` : ''}; never add a second state-management, routing or DI library.`,
      `${genRule} List the regenerated files in your report.`,
      st.l10n?.length ? `User-facing text goes into the translation files of every locale, then regenerate (${l10nRegen}); no hard-coded strings in widgets.` : '',
      `Self-check: \`${pre}dart analyze <files you changed>\` (no new errors/warnings). Run \`dart format <file>\` only if \`dart format --output=none --set-exit-if-changed <file>\` passed before your edit; else format just your lines.`,
      `Dependencies: adding one to pubspec.yaml needs approval (G8 checks the edit too). Otherwise \`${c.install || `${pre}flutter pub get --enforce-lockfile`}\`; never \`flutter pub upgrade\`.`,
      'Native files (AndroidManifest.xml, Info.plist, Gradle, Podfile, entitlements): change both platforms when the feature ships on both; note new permissions in your report.',
      'After an `await`, check `mounted` / `context.mounted` before using `BuildContext` or `setState`; dispose the controllers, streams and timers you create.',
    ],
    qa: [
      `Tests: \`${c.test || `${pre}flutter test`} > RUN/logs/test.log 2>&1\`${st.dir ? ` (RUN as an absolute path: the command changes into \`${st.dir}/\`)` : ''} (one file: \`${pre}flutter test test/x_test.dart\`). Lint: \`${c.lint || `${pre}flutter analyze`}\`: issues in files of this run are FAIL, older ones are info (count them).`,
      `Never \`flutter run\`: it never exits, even in the background. Android emulator: \`${pre}flutter build apk --debug${fl}\` → \`adb install -r ${out}build/app/outputs/flutter-apk/app-[<flavor>-]debug.apk\` (keeps data) → \`adb shell am start -n <pkg>/<activity>\`.`,
      `iOS simulator: \`${pre}flutter build ios --simulator --debug${st.flavors?.length ? ' --flavor <flavor>' : ''}\` → \`xcrun simctl install booted ${out}build/ios/iphonesimulator/Runner.app\` → \`xcrun simctl launch booted <bundle id>\`.`,
      '`flutter install` uninstalls the old app first (wipes its data): G7, only with the user\'s yes. Devices: `flutter devices`, `flutter emulators --launch <id>`; a real phone needs the manager\'s yes (R-SAFETY-3).',
      `Integration tests: \`${pre}flutter test integration_test -d <emulator id>\`. Screenshots: \`adb exec-out screencap -p > RUN/shots/<n>.png\`, \`xcrun simctl io booted screenshot RUN/shots/<n>.png\`.`,
      'Release builds need signing (`android/key.properties`: never read it, G3). No signing on this machine → CHƯA CHẠY + reason, OWNER user. `--update-goldens` only when the plan says so.',
      `Mocks (\`*.mocks.dart\`) are generated${codegen ? `: \`${codegen}\`` : ''}, never hand-written.`,
    ],
    architect: [
      `Map before planning, with file:line: lib/ layout${libs ? `, ${libs}` : ', state management, routing, DI'}, codegen, l10n${st.flavors?.length ? `, flavors (${st.flavors.join(', ')})` : ''}.`,
      `Subtasks list the Dart files to edit; generated files are never in Files: name the regenerate step instead${codegen ? ` (\`${codegen}\`)` : ''}.`,
      'ACCEPT in Flutter terms: `flutter analyze` (no new issues in touched files), `flutter test <file>`, the behaviour on the Android emulator and the iOS simulator when both ship, per flavor when the change is flavor-specific.',
      'Native changes (AndroidManifest, Info.plist, Gradle, Podfile, entitlements) get their own subtask naming both platforms.',
      `MODE init: \`init\` already filled the config from \`node "$TEAM" detect\`. Verify each value: commands run from the app dir${st.fvm ? ' through fvm' : ''}, generated-code globs (headers "GENERATED CODE - DO NOT MODIFY BY HAND", "DO NOT EDIT"), dart-define/env files in secret_globs.`,
    ],
    reviewer: [
      'A changed generated file (`*.g.dart`, `*.freezed.dart`, l10n output) must come with its source change (regenerated, not hand-edited).',
      'pubspec.yaml / pubspec.lock / Podfile.lock changes need an approved dependency change (G8/G9).',
      'Flutter correctness: `BuildContext` used across an `await` without a `mounted` check, controllers/streams/timers not disposed, `setState` after dispose, Android/iOS parity, per-flavor values kept. Missing `const` is not a finding.',
      `Static check: \`${pre}dart analyze <changed files>\`.`,
    ],
    security: [
      'Secrets: `android/key.properties`, `*.jks`, `*.p8`, `.env*`, dart-define files (G3): never read. A key in `lib/` ships inside the app binary and can be extracted: report it.',
      'Android: new `<uses-permission>`, `android:exported`, intent filters / deep links (`autoVerify`), `usesCleartextTraffic`, network_security_config. iOS: Info.plist usage strings, ATS exceptions (`NSAllowsArbitraryLoads`), URL schemes, associated domains, entitlements.',
      'Storage: tokens in `SharedPreferences` are plaintext (use flutter_secure_storage or the app\'s secure store). `print`/`debugPrint` also run in release: no tokens or PII.',
      'WebView (webview_flutter, flutter_inappwebview): JavaScript channels, file access, URLs from untrusted input. Deep-link and notification payloads that reach navigation are validated.',
      `New packages: pub.dev publisher, last release, license; \`${pre}flutter pub outdated\` → RUN/logs/.`,
    ],
    designer: [
      'Inventory: ThemeData / ColorScheme / TextTheme (`grep -rn "ThemeData(" lib`), shared widgets (lib/**/widgets/), assets and fonts in pubspec.yaml `flutter:`.',
      'Spec in Flutter terms: widget names, theme tokens (`Theme.of(context).colorScheme.…`), Material 3 or Cupertino per platform, `SafeArea`, text scale up to 200%, tap targets ≥ 48dp, dark theme if the app has one.',
      'mockup.html uses the app\'s theme colors and fonts (read them from the theme file) in a 390×844 phone frame. review-ui compares against the screenshots qa takes on the emulator/simulator (RUN/shots/).',
    ],
  }[role] || [];
  return [head, ...L.filter(Boolean).map((l) => `- ${l}`)];
}

function jsGuidance(st, role, cfg) {
  const c = cfg.commands || {};
  const head = `JS/${st.ts ? 'TypeScript' : 'JavaScript'} (${st.pm})${st.frameworks?.length ? `: ${st.frameworks.join(', ')}` : ''}.`;
  const L = {
    dev: [
      `Self-check the files you touched: \`node --check <file>\`${st.ts ? ', `tsc --noEmit -p <tsconfig>`' : ''}${c.lint ? `, \`${c.lint}\` on the paths` : ''}.`,
      `Frozen installs only (\`${c.install || 'npm ci'}\`). Adding a dependency to package.json needs approval (G8 checks the edit too).`,
    ],
    qa: [
      'The real target is what ships: the page in a browser (screenshot it), or the Capacitor/Electron app when that is the product. Dev servers run in the background (§12) and are stopped afterwards.',
    ],
    reviewer: [`Static checks on changed files: ${st.ts ? '`tsc --noEmit`, ' : ''}the project lint on the paths.`],
    security: ['New packages: `npm audit --omit=dev` (read-only) → RUN/logs/; check maintenance and license.'],
    architect: [],
    designer: ['Inventory the design tokens (CSS variables, Tailwind config, theme files) and components before proposing new ones.'],
  }[role] || [];
  return [head, ...L.map((l) => `- ${l}`)];
}

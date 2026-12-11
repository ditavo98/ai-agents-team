---
name: design-direction
description: "Pick a distinct, named visual direction for a web (JS/TS) or Flutter project before UI is built, lock it into DESIGN.md and design tokens, and avoid repeating directions used in recent projects. Use when starting UI for a new project, when the user says the UI looks generic, AI-made or the same as last time, or asks to change the app's look (\"đổi phong cách\", \"giao diện khác đi\"). Arguments: none (new direction), \"change\" (re-pick for an existing project), \"remix\" (same direction, new dial values)."
---

# Design direction

Goal: every project gets its own look, and every screen inside one project stays consistent.
This skill decides the look. It does not replace platform skills (official Flutter/Dart skills, framework skills) or a finishing skill such as Impeccable; run alongside them.

Reply to the user in the language they write in.

## Modes

- `/design-direction` with no DESIGN.md in the repo: run steps 1 to 5.
- `/design-direction change`: DESIGN.md exists. Re-run steps 1 to 4 on the current project. Only DESIGN.md and the token files may change; screens pick up the new look through tokens. Suggest doing it on a new git branch.
- `/design-direction remix`: keep the direction in DESIGN.md, propose 3 new dial combinations (change at least 2 dials by 3 or more points each), preview, lock the chosen one.

## Step 1: Read context

1. Detect the platform: `pubspec.yaml` with a flutter dependency means Flutter; `package.json` means web. Note the framework (React, Next, Vue, Svelte, Astro, plain HTML) and styling system (Tailwind v3/v4, CSS modules, CSS-in-JS).
2. Read, if present: PRODUCT.md (written by Impeccable `init`), DESIGN.md, README, existing theme/token files.
3. Read the design history: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/team.mjs" design-history` (the last 3 rows of the shared knowledge/DESIGN-HISTORY.md). If it prints a WARNING that knowledge is missing, read `.design-history.md` in the repo root instead. Note the directions, fonts and accent hues of the last 3 entries.
4. Make sure you have a brief: who the users are, the feeling in 3 words, 1 to 2 real references (products, objects, places), and anti-references (what it must not look like). If any is missing, ask for all missing items in one message. If nobody can answer, infer from the code and README and state your assumptions at the top of your reply.
5. Note the UI language. If it uses diacritics (Vietnamese, for example), every font you pick must render them; see "Fonts and languages" below.

## Step 2: Shortlist 3 directions

1. Open `references/directions.md`. Score each direction 1 to 5 for fit with the brief.
2. Drop any direction used in the last 3 history entries, unless the user asks for it.
3. Pick 3 that are far apart: at least two different type families (serif, sans, mono, display) and at least two different DENSITY values 3 or more points apart.
4. For each candidate write: name, one line on why it fits this brief, dial values, palette (bg, surface, text, muted, accent, danger; light and dark), font pair, radius, and one signature element (a memorable detail specific to this product, such as ticket-stub dividers for a travel app).
5. Do not reach for these unless the direction explicitly calls for them: Inter, Roboto or system font as display type; purple-to-blue gradients; glassmorphism; nested cards; a pill badge above the hero title; centered hero followed by three feature cards; emoji as icons.

## Step 3: Build previews

All three previews show the same sample screen with the same content, so only the direction differs. Use real-looking content from the brief, not lorem ipsum. The sample screen has: a header, a list or card section, a small form, primary and secondary buttons, and an empty state.

- Web: one self-contained file per direction at `design-preview/<slug>.html`. Details in `references/web.md`.
- Flutter: one theme per direction and one preview screen, rendered with golden tests. Details in `references/flutter.md`.

Take screenshots (web) or goldens (Flutter) if the environment can. Present the 3 options with their screenshots or file paths and the one-line rationale. Ask the user to pick one, mix ("type from A, colors from B"), or reroll. If nobody can answer, pick the highest fit score and say so.

## Step 4: Lock it in

1. Write DESIGN.md in the repo root using the format below. If Impeccable is installed, `/impeccable document` may extend it later; keep the Direction and Brief sections intact.
2. Write the token files: web per `references/web.md`, Flutter per `references/flutter.md`.
3. Record the pick: `node "${CLAUDE_PLUGIN_ROOT}/scripts/team.mjs" design-history add --project "<name>" --direction "<name>" --dials V/D/M/C --fonts "<display> / <body>" --accent "#RRGGBB"` (accent = the Light column). If it says the row is already there (remix on the same day), skip this step. If knowledge is missing, append the same row to `.design-history.md` in the repo root (create it with the header `| Date | Project | Direction | Dials (V/D/M/C) | Fonts | Accent |` followed by the separator row `|---|---|---|---|---|---|`).
4. Delete `design-preview/` (or the Flutter preview files) unless the user wants to keep them.

## Step 5: Guardrails for all later UI work

- Read DESIGN.md before building or changing any screen.
- Components use tokens only: no raw hex colors, font sizes, radii, spacing or durations outside the token files.
- After building a screen, check it visually (web screenshots at 375, 768 and 1280 px; Flutter golden tests), compare against DESIGN.md rules and anti-references, and fix before calling it done.

## Dials

| Dial | 1 | 5 | 10 |
|---|---|---|---|
| VARIANCE | strict symmetric grid, predictable sections | asymmetric sections, varied rhythm | broken grid, overlaps, unusual navigation |
| DENSITY | very airy, few items per screen | balanced | dense data UI, compact rows |
| MOTION | state feedback only | purposeful transitions | expressive, scroll-driven, springs |
| CONTRAST | soft tones (text still meets WCAG AA) | clear hierarchy | stark black and white, heavy weights |

Always respect reduced-motion settings, whatever MOTION says.

## Fonts and languages

If the UI text uses diacritics, put a test line in every preview, for example `Tiếng Việt: ăâđêôơư Ấ Ầ Ẩ Ẫ Ậ ợ ữ`, and check that it renders in the chosen font without fallback glyphs or broken stacking. Replace any font that fails. For Vietnamese, Be Vietnam Pro is a safe body or display choice; many Google Fonts list a "Vietnamese" subset, but confirm by rendering.

## DESIGN.md format

```markdown
# DESIGN.md

## Direction
- Name: <direction>
- Summary: <one line>
- Dials: VARIANCE n / DENSITY n / MOTION n / CONTRAST n
- Chosen: <YYYY-MM-DD>. Rejected: <the other two>.
- Signature: <the memorable detail>

## Brief
- Users:
- Feeling:
- References:
- Anti-references:

## Tokens
| Role    | Light | Dark |
|---------|-------|------|
| bg      |       |      |
| surface |       |      |
| text    |       |      |
| muted   |       |      |
| accent  |       |      |
| danger  |       |      |

- Type: Display "<font>" <weight>; Body "<font>" <weights>
- Scale (px): 12 / 14 / 16 / 20 / 28 / 40
- Radius: card n, input n, chip n
- Space unit: 4 (steps 4 8 12 16 24 32 48)
- Elevation: <rule>
- Motion: standard <ms> <curve>; respect reduced motion

## Components
- <3 to 6 rules for buttons, cards, lists, inputs, navigation>

## Platform mapping
- Web: <token file path and variable names>
- Flutter: ColorScheme + TextTheme + AppTokens (ThemeExtension) in lib/theme/

## Rules
- Never hard-code colors, font sizes, radii, spacing or durations in components.
- <direction-specific rules>
```

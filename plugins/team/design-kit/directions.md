Source: design-direction skill (the user's own, 2026-12-11), adapted to the team's lanes: no direct user questions, no screenshot or golden-test runs by the designer, output inside RUN.

# Direction library

Ten named directions. Each lists the feel, type, color logic, shape, layout, motion, signature ideas, fit, and default dials. Font names are Google Fonts families; if the UI language has diacritics, check that the font covers them (see "Fonts and languages" below).

Treat these as starting points: adapt the palette and signature element to the brief so two projects in the same direction still differ.

## 1. Editorial
- Feel: a well-edited magazine or long-read.
- Type: serif display (Fraunces, Playfair Display, Newsreader) with a plain sans body (Source Sans 3, Libre Franklin).
- Color: paper off-white, ink near-black, one strong accent (vermilion, oxblood, deep green).
- Shape: radius 0 to 4; hairline rules instead of boxes.
- Layout: columns, large headlines, generous margins, numbered sections.
- Motion: low; fades and underline reveals.
- Signature ideas: drop caps, section numerals, pull quotes, bylines.
- Good for: content, media, portfolios, documentation, newsletters. Weak for: dense dashboards.
- Default dials: V6 D3 M3 C7.

## 2. Swiss grid
- Feel: precise, rational, confident.
- Type: neo-grotesk (Instrument Sans, Archivo, Space Grotesk); tabular numbers.
- Color: white, black, one primary (signal red or cobalt).
- Shape: radius 0; visible grid lines allowed.
- Layout: strict 12-column grid, flush-left text, oversized numbers and headings.
- Motion: minimal, fast.
- Signature ideas: huge numerals for key figures, grid lines as decoration, rotated labels.
- Good for: B2B tools, finance, data products, agencies.
- Default dials: V3 D5 M2 C8.

## 3. Soft organic
- Feel: calm, warm, approachable.
- Type: rounded or humanist sans (Nunito Sans, DM Sans, Figtree), optionally a soft serif display (Fraunces).
- Color: warm neutrals (cream, sand), earthy accent (terracotta, sage, clay).
- Shape: radius 16 to 24; surfaces separated by tone, not shadow.
- Layout: airy, single focus per screen, large touch targets.
- Motion: gentle springs, 200 to 280 ms.
- Signature ideas: blob or pebble shapes, hand-drawn icons, paper texture.
- Good for: wellness, personal finance, education, consumer apps.
- Default dials: V4 D3 M5 C4.

## 4. Technical dense
- Feel: a tool for experts; fast, information-rich.
- Type: grotesk plus mono (IBM Plex Sans with IBM Plex Mono, or JetBrains Mono for numbers and code).
- Color: neutral greys (dark or light), clear status colors, one cool accent.
- Shape: radius 4 to 6; 1px borders; panels.
- Layout: compact tables, split panes, keyboard hints, sticky toolbars.
- Motion: minimal, 100 to 150 ms.
- Signature ideas: command palette, monospace figures, inline sparklines, kbd chips.
- Good for: developer tools, admin panels, analytics, ops.
- Default dials: V3 D8 M2 C6.

## 5. Brutalist
- Feel: raw, loud, honest structure.
- Type: heavy grotesk or mono (Archivo Black, Space Mono, Space Grotesk bold).
- Color: stark black and white plus one acid color (lime #C6FF00 or safety orange #FF5F00).
- Shape: radius 0; 2 to 3 px borders; hard offset shadows.
- Layout: visible boxes, big blocks, deliberate misalignment.
- Motion: abrupt state changes, marquees.
- Signature ideas: offset hard shadow buttons, running marquee, raw table borders.
- Good for: creative studios, events, indie products, zines. Avoid for: healthcare, banking.
- Default dials: V8 D5 M4 C10.

## 6. Playful
- Feel: fun, energetic, friendly.
- Type: chunky rounded display (Baloo 2, Fredoka, Bricolage Grotesque) with a friendly body sans.
- Color: 3 to 4 saturated hues used as fills, not gradients.
- Shape: radius 20 and up; stickers; slightly tilted elements.
- Layout: big buttons, cards with personality, illustration slots.
- Motion: bouncy springs, celebratory moments on success.
- Signature ideas: sticker badges, confetti on completion, a character or mascot slot.
- Good for: kids, games, habit trackers, social apps.
- Default dials: V7 D4 M8 C6.

## 7. Quiet luxury
- Feel: restrained, premium, unhurried.
- Type: high-contrast serif (Cormorant Garamond, Bodoni Moda) or a light sans (Manrope 300 to 400); letter-spaced small caps for labels.
- Color: ivory, charcoal, stone; muted metallic accent (#A88B5A).
- Shape: radius 0 to 2; thin rules.
- Layout: very generous whitespace, few elements, large imagery.
- Motion: slow fades, 350 to 450 ms.
- Signature ideas: thin dividers, spaced uppercase labels, full-bleed photography.
- Good for: fashion, hospitality, real estate, premium services.
- Default dials: V4 D2 M3 C5.

## 8. Retro print
- Feel: risograph posters, tickets, stamps.
- Type: characterful display (DM Serif Display, Rubik Mono One) with a sturdy body (Work Sans).
- Color: limited ink palette on cream, for example fluorescent pink #FF48B0, blue #0078BF, yellow #FFE800.
- Shape: mixed radii; perforated or stamped edges.
- Layout: poster-like sections, tickets, labels.
- Motion: low; small stamp or slide effects.
- Signature ideas: ticket-stub dividers, halftone textures, slight color misregistration offsets.
- Good for: food, events, culture, local businesses, travel.
- Default dials: V6 D4 M3 C7.

## 9. Calm utility
- Feel: familiar and native; nothing in the way.
- Type: clean sans (Geist, Plus Jakarta Sans, Be Vietnam Pro).
- Color: neutral greys plus one brand hue.
- Shape: radius 10 to 12; platform patterns (Material 3 on Android, Cupertino on iOS when Flutter is adaptive).
- Layout: standard navigation, forms first, excellent empty and error states.
- Motion: platform standard.
- Signature ideas: carefully written microcopy, illustrated empty states, one distinctive brand hue.
- Good for: productivity, enterprise mobile, form-heavy apps. Pick only when the user's brief asks for familiarity (DEC-G-026).
- Default dials: V2 D5 M4 C5.

## 10. Cinematic dark
- Feel: dramatic, immersive, launch-event energy.
- Type: wide or expressive display (Unbounded, Syne) with a neutral body sans.
- Color: near-black background, one vivid accent (not a purple-to-blue gradient), off-white text.
- Shape: radius 0 to 8; full-bleed media.
- Layout: big type over imagery, long scrolling scenes.
- Motion: scroll-driven reveals, parallax kept subtle.
- Signature ideas: film grain, oversized type cropped by the viewport, chapter markers.
- Good for: entertainment, gaming, product launches, music.
- Default dials: V7 D3 M8 C9.

## Dials

| Dial | 1 | 5 | 10 |
|---|---|---|---|
| VARIANCE | strict symmetric grid, predictable sections | asymmetric sections, varied rhythm | broken grid, overlaps, unusual navigation |
| DENSITY | very airy, few items per screen | balanced | dense data UI, compact rows |
| MOTION | state feedback only | purposeful transitions | expressive, scroll-driven, springs |
| CONTRAST | soft tones (text still meets WCAG AA) | clear hierarchy | stark black and white, heavy weights |

Always respect reduced-motion settings, whatever MOTION says.

Notation: `V/D/M/C = 4/3/5/4` in DIRECTION.md and `design-history`; `VARIANCE n / DENSITY n / MOTION n / CONTRAST n` in DESIGN.md.

## Shortlist rules

1. Score each direction above 1 to 5 for fit with the brief.
2. Run `node "$TEAM" design-history`: it prints the last 3 rows. Drop any direction used in those rows, unless the user asks for it. Note their fonts and accent hues too. `(no design history yet)` means nothing is dropped.
3. Pick 3 that are far apart: at least two different type families (serif, sans, mono, display) and at least two different DENSITY values 3 or more points apart.
4. For each candidate write in `RUN/design/DIRECTION.md`: name, one line on why it fits this brief, dial values, palette (bg, surface, text, muted, accent, danger; light and dark), font pair (with source and license), radius, and one signature element (a memorable detail specific to this product, such as ticket-stub dividers for a travel app).
5. Do not reach for these unless the direction explicitly calls for them: Inter, Roboto or system font as display type; purple-to-blue gradients; glassmorphism; nested cards; a pill badge above the hero title; centered hero followed by three feature cards; emoji as icons.

## Fonts and languages

Every font you name (DIRECTION.md, SPEC.md, DESIGN.md) carries its source and license, written as `<font> (<source>, <license>)`; read the license on the font's own page, never assume it (R-DESIGN-2).

The default market is global with English as the source language (DEC-G-028), so the test line below is only for apps that ship a locale whose text uses diacritics. If the UI text uses diacritics, check that each chosen font lists the needed subset (for Vietnamese, the "Vietnamese" subset) on its font page or in its Google Fonts CSS (via WebFetch), and replace any font that lacks it. For Vietnamese, Be Vietnam Pro is a safe body or display choice. Keep a test line in every preview, for example `Tiếng Việt: ăâđêôơư Ấ Ầ Ẩ Ẫ Ậ ợ ữ`, and write in DIRECTION.md: "not render-checked: user reviews the test line in the preview (or qa screenshots it)"; they look for fallback glyphs or broken stacking.

## DESIGN.md format

After the user picks, designer MODE spec writes `RUN/design/DESIGN.md` in this format. dev copies it to `<app root>/DESIGN.md` (app root = `stack.dir` in `.team/config.json`; empty means the repo root) and writes the token files per `web.md` or `flutter.md`.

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
- Font sources: "<font>" (<source>, <license>); "<font>" (<source>, <license>)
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

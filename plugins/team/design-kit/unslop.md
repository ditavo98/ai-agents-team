Adapted from "unslop" by Damir Sokolovsky (https://heydamir.design/unslop, @heydamir), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
Changes: condensed; code edits, scripts, screenshots, image generation and the story video removed; ranked below the project's DESIGN.md and the chosen design direction.
Precedence: anything the project's DESIGN.md or the chosen direction explicitly calls for wins over every line below (signs, Craft defaults, Levels, Do not, Checklist), except this hard list, which is always slop: hue-to-hue gradients on backgrounds, surfaces or buttons; gradient text; decorative colored glows; emoji used as icons; a ✨ sparkle for anything AI — unless the user confirms it is part of the real brand.

# Unslop: signs of AI-looking UI and their fixes

Keep the three lines above in any copy or edit of this file (CC BY 4.0). designer uses it for the `## Audit` of SPEC.md (MODE spec) and runs its Checklist in MODE review-ui; dev applies each FIX; screenshots come from qa.

## Direction (5 lines)
Before any fix, write five short lines. Derive them from what the product does and who it is for, never from what is trending.
- **Product.** What it does and for whom, in one plain sentence.
- **Character.** Two or three concrete words, like `calm, exact, a little warm` or `fast, technical, playful`. Not clean, modern, sleek, minimal or premium: they describe every template.
- **World.** The place or material the product naturally belongs to: a note app near paper and ink, a monitoring tool near instruments and night shifts, a travel app near maps and window light. It sets the tint of the neutrals, the accent and the visual.
- **Moments.** One or two places where the screen gets rich color, material and detail, chosen from what the product shows: a rendered card inside the preview, a chart whose colors each mean a series, an object from the world next to the content.
- **Signature.** One small detail only this product would have, used consistently: a live status dot for a monitoring tool, keycaps for a developer tool, a route line for a delivery app. One detail, not five.
The examples only show the shape of an answer; derive yours from the product. A real brand (a logo, color or typeface that is not slop) stays and the direction is built around it. A violet to blue gradient, sparkles and glow are slop even in the logo, unless the user says they are the brand.

## Always slop
Each line pairs a sign with its fix. Outside the hard list (Precedence, line 3), a sign is not slop where DESIGN.md or the chosen direction explicitly calls for it. (taste) marks the restrained defaults that clash most often (heavy display type, spaced small caps, springs, thick borders, scroll motion).
Flutter: the same signs on widgets: a hue `LinearGradient`/`RadialGradient` or `ShaderMask` text, a colored `BoxShadow` glow, emoji inside `Text`, `EdgeInsets`/`SizedBox` values off the 4 grid. Tailwind names below are web examples; read them as the matching widget property.
### Surfaces and color
- Purple to blue or violet to pink gradients on backgrounds, cards, buttons or the active nav item → one neutral surface, accent only where it means something
- Gradient text in headings, numbers or the logo → solid primary text color
- Colored glows, like `shadow-[0_0_20px_rgba(139,92,246,0.5)]`, `drop-shadow` on emoji or glowing pills → remove, depth from surface steps and hairlines
- Radial color washes or blurred blobs behind content → remove
- Neon or high contrast colored borders → hairline at 6 to 10% opacity (taste)
- Many near identical tints of the same hue for text, like five lavenders → three text roles from one neutral ramp
- Every element highlighted, so nothing stands out → one accent used once or twice per screen
- Glass cards with a white inner highlight and a colored shadow → plain raised surface with a hairline
### Type
- Headings at weight 800 or 900 → 400 to 500 and size for hierarchy (taste)
- Uppercase labels with wide tracking, like `NAVIGATION` or `PAID THIS MONTH` → sentence case at normal or slightly open tracking (taste)
- Too many sizes and weights on one screen → a few sizes from the scale, weights 400 and 500
- Numbers in mixed formats, like `$48,210` next to `$124,860.40`, or `07` → one format, tabular figures
- Negative letter spacing on small text → zero or slightly positive
- Italic used for emphasis → color or weight instead (taste)
### Icons
- Emoji as nav icons, label decoration or status (🏠 📥 🚀 💰 ⚠️ 📈 🔥), or inside pills and counts like `18 👤` → one line icon set or nothing, a plain number
- Icons in many sizes and colors → one size, one stroke, text role color
- Icons nudged off the column → same icon box width in every row
- A sparkle ✨ for anything AI → remove or use a plain icon only where it explains something
### Spacing
- Arbitrary values, like `mt-[13px]`, `ml-[7px]`, `h-[31px]` → steps on the 4px scale
- Rows in one list with different heights or gaps, uneven padding inside sibling cards → one height, one gap, one padding
- Groups that sit closer to their neighbours than to their own items → smaller gaps inside groups, bigger between them
- Big empty gaps above a section and cramped space below it → balanced rhythm
### Copy
- Greeting headlines, like `Welcome back, Damir! 👋` → the page or period as the title
- Exclamation marks and `!!` → plain statement
- Changes without a reference, like `+12%!!` or `3 less!!` → `+12% vs last month`, `3 fewer vs last month`
- Wordy placeholders, like `Search anything...` → `Search`
- Hype words, like supercharge, seamless, unlock, magic, revolutionize → what the thing actually does
- Trailing periods on labels and buttons → none
- Fake looking data, like `$123,456` or `[X]` → plausible numbers
### Components
- Glowing pills for counts, plans, shortcuts or status → quiet mono text or a keycap
- `PRO`, `New ✨`, `Beta 🚀` badges everywhere → remove or one quiet text badge
- Every element a full pill, from search to buttons to cards → radius by size, nested radius math
- Charts with rainbow, glowing or pill shaped bars or uppercase day labels → one or two series, muted grid and mono labels, one highlight color
- Every chart or stack in several shades of the accent, so nothing leads → neutral steps with the accent only on the one thing that matters
- Sparklines, tallies or mini bars added to every stat card → the number, its label and its change
- Equal cards side by side, each with the same chart or layout → one main chart, compact stats, varied widths
- Logo as a gradient tile with a sparkle, a gradient wordmark, a glossy orb or a glowing dot → product name as text plus a flat glyph in one solid color, or the wordmark alone
### Landing pages and heroes
- A pill badge above the headline, like `✨ Introducing X 2.0` → remove, or a quiet text link if it is real news
- A headline that could fit any product, like `Supercharge your workflow with AI`, or gradient or shimmer on it → say what the product does for whom, in solid text
- Floating blobs, orbs, grids and glowing lines behind the hero → plain background or one real product visual
- Everything stacked and centered, headline, text, buttons and a picture below → an asymmetric split or text over a large product view
- Three or more buttons, or chips and avatars stacked under the buttons → one primary and at most one secondary action
- `Trusted by 10,000+ teams`, rows of avatar dots or five stars without a source → return a QUESTION to the manager whether it is real, then make it quiet and specific or remove it
- Feature cards with an emoji, a bold title and a vague line each → fewer features, concrete copy, line icons or none
### Visuals
- Glossy 3D blobs, orbs, liquid chrome shapes or a purple nebula as the hero visual → the product itself or one concrete metaphor for what it does
- Stock robots, glowing brains, circuit lines or holograms for anything AI → remove, or show what the AI actually produces
- Text, fake buttons or a fake logo baked into an image → real text in the page, a clean image without text
- An image that does not blend into the page, with a hard edge and a different black → background matched to the page and a soft mask at the edges
- A visual on every section → one visual where it helps, usually only the hero
### Motion
- `animate-pulse`, `animate-ping` or breathing glows on things that are not live → static
- `transition-all` and `hover:scale` on cards and buttons → color or surface step on hover, a tiny scale down on press
- Bouncy springs and overshoot on simple UI → one ease-out curve (taste)
- Everything flying in on load from different directions → one short fade and rise with a small stagger
- Parallax, floating loops and elements that move on scroll → static layout (taste)
- Animating width, height, top or left → transform and opacity
### Template look (not slop, but what a cleaned up screen falls back to when nobody decided)
- Pure grey #161616 page, Inter, white text and the old brand color on one button, on a product whose world is warm or bright → a ramp tinted toward the world and an accent from it
- A headline that would fit another product if you swapped the name → say what this product does, with its own nouns
- A hero visual that is an empty box or a generic picture → a product preview in code or an image from the world
- Every product getting the same layout, type and palette → let the direction choose

## Craft defaults
Starting values when DESIGN.md is silent. A project with a good system keeps its values and only fixes how they are used; these are starting points, not a house style, so the direction may move them. Run the passes in order, each across the whole screen.
1. **Spacing.** 4px grid: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128 (any multiple of 4 is fine, 2px nudges inside small controls). Same thing, same size.
   Inside a control 4–12, related items 2–8, groups 12–24, sections 32–64 (landing 80–128); space inside a group is smaller than between groups.
   Row heights 32 compact, 36 default, 40–44 touch. Padding: panels and sidebars ~16, cards 20–24, page edges 24–32.
   Nav rows 32–36, gap 2–4, section label 24 above and 8 below. Icons, labels and numbers each line up in one column.
2. **Color.** One neutral ramp tinted toward the world at very low saturation; app and dashboard surfaces stay grey, the world shows in the accent, the charts and the moments.
   Graphite dark: bg #141415, card #19191b, raised #232325, text #ededed / #a1a1a6 / #85858b. Light: bg #fafafa, card #ffffff, raised #f4f4f5, text #171717 / #525252 / #737373.
   Three text roles, hairlines = primary text at 6–10%. One accent (the real brand color, else from the world; not purple to blue unless the brand is) on a few percent of the screen, 4.5:1 for text on it.
   Semantic colors only carry meaning (positive #4cc38a dark / #16a34a light, negative #e5484d / #dc2626). Gradients only as a tone shift inside one neutral. Dark depth = surface steps + hairline; light shadows `0 1px 2px rgba(0,0,0,0.05)`, floating `0 8px 24px rgba(0,0,0,0.06)`.
3. **Icons.** The set the project already has; a new set (e.g. lucide) is a new dependency and needs the user's yes (G8). 16 or 18px, stroke 1.5, text role color, one box width, 8–10 gap to the label. Drop icons that add nothing; categories that need color get a small status dot.
4. **Copy.** Headlines say what the product does for whom, with facts already on the page. No `!`, no greeting titles, short labels, changes with a reference, no period on short strings, no hype or `AI-powered` on everything.
   Unverifiable claims (`10x faster`): return a QUESTION to the manager; quiet and specific if real, removed otherwise. Mock data looks real. Badges go unless needed, then quiet text.
5. **Type.** By character: precise (Geist, Inter, IBM Plex Sans, a mono for figures), warm (Instrument Sans, DM Sans, Figtree), editorial (serif headlines: Newsreader, Instrument Serif, Fraunces), playful (Space Grotesk, Bricolage Grotesque). One family plus at most one partner; a display serif only for large headlines. Keep a real brand font.
   Size/line height: meta 12/16, captions 13–14/20, body 14–15/20–22, card figures 28–32 tabular, page title 28–36/1.15, hero 56–72 desktop and 36–44 mobile at 1.02–1.08. Weights 400 and 500, 600 for rare emphasis; hierarchy from size and color.
   Sentence case, no italic emphasis. Letter spacing 0 under 16px (0.01em fine on small muted text), −0.02em from 40px, −0.03em from 56px. Numbers `tabular-nums`, one format.
6. **Layout.** Keep the sections and their order. Apps keep app proportions: sidebar 240–280, fluid content capped ~1440–1600, header 56–64, never a narrow centered column; main chart ≥ two thirds wide, 280–360 tall.
   Landing hero: a scene with the text on its calm part, an asymmetric split (visual ≥ half), or text over a large product view; stacked and centered only for a short hero with no visual. Long headlines align left.
   One primary and at most one secondary action; quiet nav (logo, links, one button, log in as a text link). The first screen is composed as a whole, no dead band. Mobile stacks in reading order, simpler preview, no text under 11px.
7. **Details.** Radius: keycap/tag 4–6, row/input/button 8–10, card 12–16, panel 14–20; nested inner = outer − padding, never below 4 (16 card, 8 padding → 8). Not everything a pill.
   Counts and meta as quiet mono text, shortcuts as keycaps. Charts: muted grid, mono labels, one main chart, one accent per chart, chart type fits the data. Stat cards: a label, a figure and a change.
   Active state = small surface step with a hairline highlight. Hover and focus stay in the palette, visible focus ring. Logo = product name in the main family plus a simple mark. Signature only where it belongs.
8. **Visuals.** Filler goes. Apps rarely need images: moments come from the product (a careful chart, figures, real content); physical things like a payment card are built in code. A landing hero shows something true: a scene from the world, or a product preview in code with plausible data and one moment.
   Images are not generated here: write the prompt and leave an unlabeled slot of the right size. Generating is a paid API call that needs the user's yes (G7); every image lists its source and license (R-DESIGN-2).
9. **Motion.** One curve, `cubic-bezier(0.22, 1, 0.36, 1)`. Hover, press, toggles 120–180ms; menus 160–220ms; entrances and sheets 300–500ms; stagger 40–60ms for at most six items.
   Rise 6–12px on enter, press scale 0.97–0.98. Transition color, background, border, opacity and transform only, named (no `transition-all`); never width, height, top, left, margins or large blurs.
   Remove loops without a reason and anything that moves more than a few pixels on hover. At most one entrance on load.

## Levels
Read the audit honestly before planning anything.
- **Heavy**: many signs across color, type, icons and copy → the full audit and all nine passes.
- **Light**: a mostly designed screen with a few signs left → fix only what the audit found; take the direction from the existing brand and keep its palette, type, layout and visual. Bigger ideas are suggestions, not changes.
- **None**: say so plainly; at most three small refinements with exact values, returned as a QUESTION to the manager; dev changes nothing until the user says yes. Never change a good screen just to make it different.

## Do not
- Rename the product, even when the name has AI in it. Keep a real logo. A slop logo (an emoji, a sparkle in a gradient tile) is redrawn flat: the wordmark alone in the new type, or a simple glyph from the product's idea in one solid color. Never a glossy or gradient ball, a glow or a gradient tile.
- Change what the product is. Keep its features, content and the order of sections unless the user wants more. Placeholder content that means nothing may be replaced with content that does.
- Replace removed decoration with new decoration, or swap one trend for another, like glass, grain, noise, neon or bento grids.
- Invent features, claims or data.
- Fall back to the same look for every product. The direction decides the palette tint, type and visual, not habit.

## Checklist
- [ ] The direction (DESIGN.md or the 5 lines) is written and every pass follows it
- [ ] Every spacing value is on the 4px scale and equal things have equal sizes
- [ ] Icons, labels and numbers each sit in one aligned column
- [ ] One tinted neutral ramp, three text roles, one accent with enough contrast
- [ ] No hue gradients, gradient text, glows, colored shadows or color blobs
- [ ] No emoji left in the interface
- [ ] One icon set at one size and stroke
- [ ] Type chosen for the character, no negative tracking on small text; weights 400 to 600, no uppercase tracked labels, no italic (taste)
- [ ] Right to left and CJK screens follow the RTL and CJK references of the original unslop (https://heydamir.design/unslop): `dir` and `lang` set, logical properties, mirrored layout, a family drawn for the script, zero letter spacing on Arabic
- [ ] No exclamation marks, no trailing periods on short strings, no greeting headline, no unverified claims
- [ ] Numbers in one format with tabular figures
- [ ] Nested radii add up
- [ ] Table row states read apart: header, value in use, selection and keyboard focus are each recognizable
- [ ] Buttons share the control radius, no square corners against the component style
- [ ] A hero has a real visual or a product preview with at least one moment, never filler and never a labeled placeholder
- [ ] The first screen is composed as a whole with no dead empty band
- [ ] No looping motion, one easing curve, no animated layout properties; no bouncy motion (taste)
- [ ] Template check: swap the product name for another product's. If the screen still fits, push the direction harder in the copy, the visual and the signature detail

---
Part of unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, adapted for the team design kit. Keep this credit in copies and adaptations.

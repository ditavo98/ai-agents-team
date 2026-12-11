Source: design-direction skill (the user's own, 2026-12-11), adapted to the team's lanes: no direct user questions, no screenshot or golden-test runs by the designer, output inside RUN.

# Web (JS/TS) implementation

## Previews

designer writes one self-contained file per direction: `RUN/design/directions/<slug>.html` (slug = the direction name in kebab-case, e.g. `soft-organic`). Inline CSS, a Google Fonts `<link>` with `display=swap` is fine, no build step. Every preview uses the same sample content and the same structure; only tokens and direction-specific details change. The sample screen has a header, a list or card section, a small form, primary and secondary buttons, and an empty state, with real-looking content from the brief, not lorem ipsum.

Screenshots of the previews (375 and 1280 px wide): qa only, and only if the project already has Playwright; adding it needs the user's yes.

## Tokens

dev writes the token file after the user picks, with the values from DESIGN.md. If the project already has a token system, put the DESIGN.md values into it instead of adding a second one (R-SCOPE-5).

Use semantic names, never names of colors. Prefix every token with `--ds-` so it never collides with framework variables (Tailwind v4 uses `--color-*`, `--font-*`, `--radius-*`). Put them in `src/styles/tokens.css` (or the project's global stylesheet):

```css
:root {
  --ds-bg: #F6F1E9;
  --ds-surface: #FFFDF8;
  --ds-text: #2B2620;
  --ds-muted: #7A6F62;
  --ds-accent: #D9683A;
  --ds-danger: #B3261E;

  --ds-font-display: "Fraunces", Georgia, serif;
  --ds-font-body: "Nunito Sans", system-ui, sans-serif;

  --ds-radius-card: 16px;
  --ds-radius-input: 12px;
  --ds-radius-chip: 999px;

  --ds-space-1: 4px;  --ds-space-2: 8px;  --ds-space-3: 12px; --ds-space-4: 16px;
  --ds-space-6: 24px; --ds-space-8: 32px; --ds-space-12: 48px;

  --ds-motion: 220ms;
  --ds-ease: cubic-bezier(0.2, 0, 0, 1);
}

[data-theme="dark"] {
  --ds-bg: #1C1A17;
  --ds-surface: #26231F;
  --ds-text: #EFE8DC;
  --ds-muted: #A89C8C;
  --ds-accent: #F08A5D;
  --ds-danger: #F2B8B5;
}

@media (prefers-reduced-motion: reduce) {
  :root { --ds-motion: 0ms; }
}
```

### Tailwind v4

Map the tokens in the main CSS file so utilities such as `bg-surface`, `text-ink`, `font-display` and `rounded-card` follow them:

```css
@import "tailwindcss";
@import "./tokens.css";

@theme inline {
  --color-bg: var(--ds-bg);
  --color-surface: var(--ds-surface);
  --color-ink: var(--ds-text);
  --color-muted: var(--ds-muted);
  --color-accent: var(--ds-accent);
  --color-danger: var(--ds-danger);
  --font-display: var(--ds-font-display);
  --font-body: var(--ds-font-body);
  --radius-card: var(--ds-radius-card);
  --radius-input: var(--ds-radius-input);
}
```

### Tailwind v3

In `tailwind.config.js`, point `theme.extend` at the same tokens, for example `colors.accent: 'var(--ds-accent)'` and `borderRadius.card: 'var(--ds-radius-card)'`.

## Changing direction

When the user asks to change the look (designer MODE direction, `change`), dev rewrites only the values in `tokens.css` from the new DESIGN.md; token names stay the same, so the Tailwind mapping does not change. Components stay untouched. qa re-shoots the main screens and compares.

## Checks after each screen

- Screenshots at 375, 768 and 1280 px (qa).
- Search for hard-coded values outside token files (read-only), for example: `grep -rnE "#[0-9a-fA-F]{3,8}\b|[0-9]+px" src --include=*.{tsx,jsx,vue,svelte} | grep -v tokens`.

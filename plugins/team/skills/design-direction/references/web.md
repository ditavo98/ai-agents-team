# Web (JS/TS) implementation

## Previews

One self-contained file per direction: `design-preview/<slug>.html`. Inline CSS, a Google Fonts `<link>` with `display=swap` is fine, no build step. Every preview uses the same sample content and the same structure; only tokens and direction-specific details change.

If Playwright is available, screenshot each preview at 375 and 1280 px wide:

```js
// scripts/shoot-previews.mjs  (run: node scripts/shoot-previews.mjs)
import { chromium } from 'playwright';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve('design-preview');
const browser = await chromium.launch();
for (const file of readdirSync(dir).filter(f => f.endsWith('.html'))) {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.goto('file://' + resolve(dir, file));
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: resolve(dir, `${file.replace('.html', '')}-${width}.png`), fullPage: true });
    await page.close();
  }
}
await browser.close();
```

## Tokens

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

`/design-direction change` rewrites the values in `tokens.css`; token names stay the same, so the Tailwind mapping does not change. Components stay untouched. Re-shoot the main screens and compare.

## Checks after each screen

- Screenshots at 375, 768 and 1280 px.
- Search for hard-coded values outside token files, for example: `grep -rnE "#[0-9a-fA-F]{3,8}\b|[0-9]+px" src --include=*.{tsx,jsx,vue,svelte} | grep -v tokens`.
- If Impeccable is installed: `npx impeccable detect src/`.

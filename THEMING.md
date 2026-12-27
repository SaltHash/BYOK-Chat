# Theming

BYOK Chat ships five theme families, each with a dark and a light palette. A
family owns its colours **and its type**: switching from Ridge to Gold
changes the palette and all three font roles together.

| Family | Dark key | Light key | Display | Body | Mono |
| --- | --- | --- | --- | --- | --- |
| Ridge (default) | `ridge` | `ridge-day` | Bricolage Grotesque | Figtree | IBM Plex Mono |
| Twilight | `twilight` | `twilight-light` | Gabarito | Onest | DM Mono |
| Gold | `gold` | `gold-day` | Gabarito | Instrument Sans | Martian Mono |
| Verdigris | `verdigris` | `verdigris-day` | Bricolage Grotesque | Hanken Grotesk | Spline Sans Mono |
| Plum & Rose | `plum` | `plum-day` | Young Serif | Figtree | IBM Plex Mono |

Mode is `system`, `light` or `dark`. System follows `prefers-color-scheme` and
falls back to dark when the media query is unavailable. The default is Ridge
plus System.

## Tokens

The runtime sets `data-theme` (family) and `data-mode` (`light`/`dark`) on
`<html>`. Every token is a CSS custom property, defined per family and mode in
`src/index.css`. Components use the variables only — never a colour literal.

| Token | Role |
| --- | --- |
| `--bg` | Main chat canvas |
| `--side` | Sidebar and navigation rail |
| `--surf` | Headers, composer, panels, cards, settings pages |
| `--hov` | Raised: hover, user bubbles, fields inside panels, chips, code headers |
| `--bor` | Quiet divider between regions |
| `--bors` | Strong edge for interactive controls (3:1) |
| `--tx` | Primary text |
| `--mu` | Secondary text, placeholders, inactive icons |
| `--ac` | Accent: Send, links, focus, toggles, progress, streaming cursor |
| `--ach` / `--acp` | Accent hover / pressed |
| `--acx` | Text or icon on an accent fill |
| `--ac2` | Secondary accent: badges, beta tags, citations, search matches, reasoning label |
| `--ok` `--warn` `--er` `--info` | Status only: toasts, banners, validation, connection and usage states |
| `--code` / `--codeh` | Code block / its header |
| `--c2`..`--c5` | Syntax: strings, numbers/constants, types, extra keyword hue |
| `--bor` etc. semantic aliases | `--sidebar`, `--surface`, `--raised`, `--border`, `--border-strong`, `--fg`, `--fg-muted`, `--accent*`, `--on-accent`, `--accent-2`, `--success`, `--warning`, `--error`, `--accent-subtle`, `--accent-2-subtle`, `--scrim`, `--focus-ring` |

Derived values come from the palette, not from a component:
`--accent-subtle` is the accent at 14% (dark) or 12% (light), `--scrim` is black
at 55%/35%, and the focus ring is the accent.

## Surface layering

Depth is tone, not shadow.

1. `bg` — conversation canvas.
2. `side` — chat history and rail.
3. `surf` — headers, composer shell, cards, settings.
4. `hov` — hover, user messages, inner fields, chips, code headers.
5. Overlays — `hov` + 1px `bor` + a quiet shadow. Modals put `--scrim` behind
   them.

Dark palettes climb from the canvas (sidebar, panel, raised). Light palettes
mirror the shipped scales: the sidebar is a tint below the canvas, panels lift
toward white, and raised sits just below the panel. The sidebar-to-canvas step
is the smallest, so the rail reads as the same room as the conversation.

## States and colour discipline

- Hover: background to `hov`.
- Selected/active: `accent-subtle`, text stays `tx`; optionally a 2px `ac`
  leading bar.
- Pressed accent-filled control: `acp`.
- Focus: 2px `focus-ring` with 2px offset, on every focusable element.
- Disabled: `mu` at 50%.

Accent is the one loud colour, and only for Send/confirm, links, focus, on
toggles/checks/sliders, progress and the streaming cursor, plus text selection
via `accent-subtle`. Never for body text. `accent-2` is for unread/new badges,
beta tags, citation chips, search matches and the reasoning label. `ok`, `warn`,
`er` and `info` are status only and always pair with an icon or a label.

Assistant messages sit on `bg` with no bubble; user messages use `hov` with `tx`.
Code blocks use `surf` with a `hov` header. Inline code uses `hov` and the mono
font. Tables use `bor` lines and a `surf` header. Blockquotes get a 3px `bor` bar
and `mu` text. `color-scheme` follows the mode; scrollbars use `bor`/`hov`;
large images dim to 92% brightness in dark modes.

## Type

- `--font-body`: assistant text (16px/1.65, weight 400, ~75ch), all UI chrome
  (14px, weight 500), controls and menus.
- `--font-display`: wordmark, empty-state greeting, page and modal titles,
  section headings in long replies.
- `--font-mono`: code (13px), timestamps, token/usage counts, shortcut hints,
  model IDs.
- Numbers that line up use `font-variant-numeric: tabular-nums`.

Fonts are self-hosted from `public/fonts`, declared with `font-display: swap`
and real fallbacks (`ui-serif` for Young Serif, system sans otherwise,
`ui-monospace` for mono). A family's type rules live in its
`[data-theme="<family>"]` block; custom presets set the three variables inline
from their saved `fonts`.

## Adding or changing a theme

1. Add the palette key and values in `THEME_COLORS` (`src/store.ts`) and the
   matching `[data-theme][data-mode]` block in `src/index.css`.
2. Keep `bg`/`side`/`surf`/`hov`, text, accent, status and syntax values in step
   between the two files; `src/contrast.test.mjs` fails on drift.
3. Run `bun test src/contrast.test.mjs src/colorTokens.test.mjs`.
4. If the persisted shape changes, bump `STORE_VERSION` in
   `src/persistence.ts`.

Custom themes store three base colours, a 0–100 contrast value and three font
names. Custom keeps separate light and dark drafts. Selecting Custom resumes
the current mode's draft. Changing its base replaces the three primary colours
while preserving contrast, typography and explicit advanced choices.
`customPalette()` derives the full token set in OKLCH so every hue gets
the same perceived surface ladder: dark surfaces lift, light surfaces tint down
at the rail and lift panels toward white. Accent hover/pressed stay in the
accent hue, `accent-2` is a complementary badge hue, and status/syntax colours
keep recognisable semantic families. At 0% every surface collapses onto the
canvas; 50% matches the shape of the shipped scales; 100% separates further
without flipping past black or white.

## Rules for new components

- Take colours only from `var(--token)`; no hex, `rgb()` or `hsl()` in
  components. `src/colorTokens.test.mjs` enforces this (the palette files, the
  pre-DOM artifact fallback, the categorical graph palette and the colour
  picker's hue ramps are the declared exceptions).
- Choose the layer first (`bg`, `side`, `surf`, `hov`), then text (`tx`, `mu`),
  then an accent only if the element is one of the accent roles above.
- Add the focus ring to anything focusable; check it on `hover` and `side`.
- Test the change in at least one dark and one light family.

# Design tokens

The Studio (`src/studio/ui/app.css`) and the icon of the Kiro extension use the visual language of kiro.dev, so the tools look at home next to Kiro. This page lists what was measured, where it is used, and what was left out on purpose.

Daemonize is not affiliated with Kiro or AWS.

## How it was measured

- Source: the home page of kiro.dev, light version, on 2026-11-26 (a screenshot of its heading, text and buttons; the colours were read from its pixels).
- Violet steps and code colours come from the earlier measure of the computed styles of kiro.dev (home page and one documentation page, 2026-11-17).
- Only a few pages were measured: if kiro.dev changes, measure again before editing a value.

## Tokens

| Group | Values |
|---|---|
| Page and surfaces | paper `#f2f1f4`, white `#ffffff` for cards and fields; derived: tile `#faf9fb`, `#e9e7ed`, `#eeecf1`, lines `#dcd9e2` and `#b8b3c1` |
| Text | ink `#352f3d`, secondary `#4a464e`; derived: `#5d5864`, `#615d68` |
| Violet | 500 `#9147ff` (buttons, focus), 600 `#8728e6` (hover), 700 `#7a0ecd` (links), 800 `#622ab7`, 900 `#471d86`, 300 `#c59eff` (lines) |
| States | derived, dark text on a light tint: green `#0f6b3f`, yellow `#6d4f00`, red `#b0172f`, blue `#1b4f9e`, teal `#0b5c63` |
| Code blocks | `#211d25` with `#d4d4d8`, as on the Kiro documentation; terminal screens in `#35d482` |
| Radii | 16, 12, 8, 6, 4 px, pill 9999 px |
| Shadows | `0 1px 3px rgba(53,47,61,.08)`, `0 12px 28px rgba(53,47,61,.18)` |
| Motion | `0.15s cubic-bezier(0.4, 0, 0.2, 1)`, only when the user has not asked for reduced motion |

In `app.css` the measured ones are the `--kiro-*` variables. The semantic variables (`--bg`, `--panel`, `--text`, `--purple`, ...) point to them or hold a derived value, and no colour literal may appear outside `:root` (a test checks it).

## Components

| Component | Studio | Selector |
|---|---|---|
| Typeface | headings, navigation and buttons in the system fixed-width face (Cascadia Mono first), text in the system sans-serif | `--mono`, `--sans` |
| Page | one flat colour, no glow; the header is separated by a thin line | `body`, `.app-header` |
| Primary button | violet, white text, radius 16, hover: darker violet | `.btn-primary` |
| Outline button | ink 1 px border, radius 16, hover: ink fill, white text | `.btn`, `.btn-quiet` |
| Navigation | fixed-width, selected page on white with a violet underline | `.main-nav a` |
| Input | white, radius 12, 1 px line | `.input` |
| Check box | 16 px, violet | `input[type="checkbox"]` |
| Card | white, radius 16, thin line | `.card`, `.panel`; `.tile`, `.state`, `.legend` use the tile surface |
| Inline code | `#ebe9ef`, 1 px line, radius 4 | `code` |
| Tabs | grey tray, selected tab on white, radius 8 | `.toolbar-group` |
| Alerts | dark yellow on a light yellow tint | `.write-note`, banners |

Badges and chips, tables, dialogs, progress bars, the state graph and the timeline are **derived** from the tokens above.

## Accessibility

`tests/unit/studio-ui-contrast.test.ts` keeps text at 4.5:1 or more (3:1 for the focus ring and other marks). Two choices come from it:

- Text in violet uses `#7a0ecd`: the button violet `#9147ff` is below 4.5:1 as text on the paper grey.
- White on `#9147ff` is about 4.6:1: thin margin, so no smaller text on that fill.

The `forced-colors` and `print` blocks of `app.css` keep their own colours.

## The extension

- The side panels are native tree views: they follow the theme of the editor (Dark, Light, high contrast). Code there may name theme colours (`charts.green`, `charts.yellow`, `charts.red`, ...) and never a hex value. `tests/extension/static/no-hardcoded-colors.test.ts` checks it.
- `kiro-extension/media/icon.svg` is the source of `media/icon.png` (`npm run icon` in `kiro-extension/`). It is also the source of the shield path used by `src/studio/ui/favicon.svg` and by the inline logo in `src/studio/ui/index.html`, which colours its two marks with `--logo-shield` and `--logo-check`. The Marketplace needs a PNG. The sidebar icon `daemonize.svg` stays monochrome.

## Left out on purpose

- The AWS fonts (Diatype and Diatype Mono): they belong to AWS. System fonts stand in.
- The Kiro logo and ghost: the extension icon is an original shield.
- The Studio logo is an original shield with a check mark, drawn as an outline (stroke `#9147ff` for the shield, `#622ab7` for the check; the tab icon keeps `#c59eff` on its dark square). It is not the Kiro logo.

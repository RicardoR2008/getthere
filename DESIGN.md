# GetThere design

This file is the source of truth for how GetThere looks. The stylesheets (`android/app/src/main/assets/web/css/`),
the widget code (`widget/Track.kt`, `res/layout/widget_*.xml`) and the icon drawables follow it. Two scripts check
that they do (see "Checks" at the end); change this file and the code together.

## Direction: "platform sign"

**Concept.** GetThere reads like a CTA platform sign: black and white plates, a line's colour only where it
means that line, and the next arrival set big, like a departure board.

- Aim for: legible at a glance, calm, plainly Chicago.
- Avoid: glass and glow, a "dashboard" look, the generic app template (rounded cards, gradients, pills).
- References: CTA platform signs and line strips, the Train Tracker arrival boards, the line diagrams on
  platform maps, and Big Shoulders, the typeface made for Chicago's city design system.
- Directions considered:
  1. **Platform sign** (chosen): neutral surfaces, colour only for lines. It works on both the dark and the light
     map, and the eight line colours stay meaningful because nothing else competes with them.
  2. Night map: deep blue-black with glowing lines. Rejected: neon on near-black is the look the skills call out.
  3. Paper timetable: cream paper and a serif. Rejected: weak at night and on the dark map.
- Signature move: the departure board. Times in big condensed numerals, hairline rules between rows, and the
  line drawn as a diagram with tick marks (vehicle sheet and widget).

The design skills start with discovery questions. Asking wasn't possible, so these are my readings: the user is a
Chicago rider at a stop with the phone in one hand; the primary action is "when does the next one come"; three
words for the feel are plain, legible, local.

## Type

- **Big Shoulders** (variable, weight 800): titles and arrival times. **Barlow Semi Condensed** 500 and 600: all
  other text. Both are bundled (SIL Open Font License) because the page may only load fonts from the app.
  Compared on real screens (a departure board and a sheet): Big Shoulders and Barlow Condensed for times, Barlow
  Semi Condensed and Fira Sans Condensed for text.
- API keys are shown in the system monospace so 0/O and 1/l differ. That is the only other face.
- One scale, ratio 1.2 from 14px, rounded to whole pixels. The widgets use the same steps in sp.

| Token | Size | Used for |
| --- | --- | --- |
| `--fs-1` | 12px | map attribution; widget stop names and "toward" line |
| `--fs-2` | 14px | secondary lines, chips, tabs, section labels, notes; widget header and status |
| `--fs-3` | 17px | body, list rows, buttons, inputs, multi-sentence copy; Countdown widget stop |
| `--fs-4` | 20px | widget setup step titles; Train approaching widget stop |
| `--fs-5` | 24px | card titles, the picked stop, time in a card |
| `--fs-6` | 29px | sheet titles, arrival times, empty-state headings; Train approaching widget time |
| `--fs-7` | 35px | the GetThere name in Settings; Countdown widget time |
| `--fs-8` | 42px | page titles (Nearby, Saved) |

Weights: 500 body, 600 emphasis, 800 display. Labels are in sentence case with no letter-spacing. Figures are
tabular everywhere, so times don't jump as they count down. Headings balance their lines; paragraphs wrap "pretty".

## Colour

Neutral surfaces carry nearly everything; text is near-black or near-white; colour appears only as a transit
line's own colour. Raised surfaces are lighter in the dark theme.

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--bg` | #0E0E0F | #EFEEEA | page and window background |
| `--surface` | #161618 | #FFFFFF | sheets, cards, floating controls, tab bar |
| `--surface-2` | #1D1D20 | #F6F5F2 | fields, toggles that are off |
| `--surface-3` | #29292D | #E8E6E0 | pressed tint, quiet pills, placeholders |
| `--rule` | #2C2C30 | #E1DFD8 | hairlines between rows, the 1px ring around surfaces |
| `--border-2` | #6C6C71 | #85837C | control edges (fields, switch track, segmented control): 3:1 on every surface |
| `--text` | #F3F2EE | #121212 | text |
| `--text-2` | #ABAAA4 | #55544E | secondary text |
| `--text-3` | #8A8984 | #6B6A64 | placeholders and notes (still 4.5:1) |
| `--solid` | #F3F2EE | #121212 | the one "sign" fill: primary buttons, selected segments |
| `--ink-on-solid` | #0E0E0F | #FFFFFF | text on `--solid` |
| `--warn` | #E9B44C | #8A5A00 | delayed, key problems |
| `--danger` | #FF8A7A | #B3261E | errors |
| `--bus-bg` | #F3F2EE | #121212 | route-number plates (a bus route has no colour of its own) |
| `--bus-ink` | #0E0E0F | #FFFFFF | text on a route plate |
| `--il-panel` | #262628 | #F7F6F3 | empty-state scenes: the panel |
| `--il-line` | #5C5C62 | #B4B2AB | scenes: the one hairline colour |
| `--il-surface` | #323236 | #FFFFFF | scenes: the floating card |
| `--il-stroke` | #DEDDD8 | #121212 | scenes: icon fill |
| `--il-stroke-soft` | #85848A | #9A9890 | scenes: row markers |
| `--il-fill` | #48484D | #DAD8D2 | scenes: placeholder bars |
| `--il-accent` | #C60C30 | #C60C30 | scenes: the one accent (the Red Line's colour) |
| `--il-shadow-c` | #000000 | #121212 | scenes: shadow colour |

Line colours are CTA's (from the schedule data). At night Brown, Purple and Blue use lighter shades of the same
hue so they read on the dark map and the dark widget. Text on a line colour is white or near-black, whichever
has more contrast (blue, green, orange, pink and yellow get near-black ink); the widget uses the same rule.

The native shell (window background, widget card) uses the same values: the widget card is `--surface`, its text
`--text` and `--text-2`, its time tags `--surface-3`.

## Shape and depth

| Token | Size | Used for |
| --- | --- | --- |
| `--r-s` | 4px | controls: buttons, chips, fields, toggles, floating buttons, the logo plate, toasts |
| `--r-l` | 12px | surfaces that hold things: sheet, search bar, results, cards, the widget preview outline |

Plus fully round (switches, radio marks, the round pressed state behind icon buttons). Nothing is rounder than 16px.
Nested corners are concentric when they are close (inset of 24px or less on both sides): the 40px logo plate sits
8px inside the 12px search bar, so its corner is 4px. A notice (banner, key box, the picked stop) is a square plate
with a 4px black bar on the left, like a sign. Depth is a 1px ring plus tight shadows (blur at most 8px), never a
border plus a wide soft shadow; borders are only dividers, fields and states.

## Space and touch

4px grid. Every control is at least 48 x 48px (Android's minimum), including the widget's refresh button, which
is a 48dp target over the widget's top-right corner. Text follows the phone's font size: the web views scale with
it up to 200%, and the widget picture grows with it up to 2x and drops labels that no longer fit.

## Motion

Only transform and opacity move. Buttons press to 96%. The sheet slides up in 0.32s. Nothing animates on its own:
no pulsing "live" dot, no entrance animation when a list refreshes, and placeholders don't shimmer. Loading shows
static placeholder rows the height of the real rows, only the first time. With "reduce motion" on, the sheet and
the toast fade instead of sliding, and pressed controls dim instead of shrinking. The trains on the map still move
between reports: that is the app's content, not decoration.

## Icons

One 24-unit line set, drawn with `currentColor`, at three sizes (24, 20 and 16px) whose stroke always draws 2px on
screen. The selected tab swaps to a filled variant. No characters stand in for icons.

## Empty states

A small abstract scene of the page (spotkit method on a 160 grid): one panel, one floating card that carries the
only shadow, short-over-long bars instead of words, one hairline width (0.5) and colour, and at most two accent
elements. Then a heading that says why it's empty, one sentence, and a button for the next step.

## Logo

A line coming in level, turning 45 degrees and ending at a ring: your stop. One stroke weight (3 of 32 units) for
the line and the ring in every variant. In the app it sits on a solid plate, inverted per theme. The app icon is
the mark alone on a near-black tile, about 68% of the visible tile; the themed (monochrome) icon draws the ring as
a real hole and stops the line at the ring's edge.

## Trip planning

- **From / To fields** have visible labels. Suggestions list your location first, then 'L' stations and bus stops
  from the bundled data (instantly), then addresses and places from Transitous once you stop typing.
- **Route cards** use the card shape: the duration in the display face, the clock times, the rides as line chips or
  route plates with walking minutes between them (chevron icons, never arrow characters), and one line saying where
  and when the first ride leaves.
- **A route's steps** hang on a vertical line in each ride's colour, dotted for walking, like the stop list in a
  vehicle's panel. The first CTA ride shows live times when CTA has them.
- **Saved routes** keep the route you picked (its rides, stations and stops, not its map line or clock times),
  with your note as the title and the rides in words under it ("Brown Line, then Red Line, Quincy to Addison").
  Opening one plans again and goes straight to that route; in widget setup, one tap fills every step.
- **Credit**: "Routes and addresses by Transitous", with a link to its sources, wherever routes are shown.
- **Icons**: directions (a road-sign diamond with a turn arrow; filled when its tab is selected), walk, swap. None of
  them looks like the logo.

## Widget notes

A note is any text up to 60 characters. The big widget shows it after the line's name in the header, and a note too
long for one line takes a second one when the widget is at least 170dp tall (shorter, it ends in "…" so the track
keeps its room); the small one uses it as its header (up to two lines) and moves the line's name to its last line.
When you choose where you get off, the stop line reads "Belmont to Jackson"; without one, a note pushes the
direction under it ("Belmont toward Howard"). The setup screen's preview is drawn at the size the home screen gives
the widget, so what it shows, cut-offs included, is what you get.

## Content

Sentence case. No text joined by middle dots: commas, line breaks or columns instead. Each fact once per region
(the bus-key explanation appears once per screen). A disabled button says why next to it. Empty states offer a
next step. US English.

## Rules and where they come from

Each quote is copied from the skill file named after it; `verify-design.mjs` checks every one against the file.

**frontend-design-deslop**

> “Primary face is NOT Inter, Roboto, Arial, Open Sans, Lato, or system-ui.” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “Limit to 6 to 8 sizes to avoid clutter.” — `samber__cc-skills__skills__frontend-design-deslop__references__typography.md`

> “Radius <= 16px on small cards, the hard ceiling; anything past that is blob-rounding,” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “No hairline border AND wide diffuse shadow on the same element.” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “No decorative glassmorphism (blur/glass/glow used for looks rather than to solve layering).” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “do not animate layout properties (width/height/top/left) or ignore prefers-reduced-motion” — `samber__cc-skills__skills__frontend-design-deslop__SKILL.md`

> “prefers-reduced-motion is honored (motion swapped for a fade, not a blunt global zero).” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “Icons are not scaled far beyond their design size; no emojis as icons.” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “Every interactive component specifies hover, active, focus, disabled, and (where relevant) loading, error, selected, not just rest.” — `samber__cc-skills__skills__frontend-design-deslop__references__slop-checklist.md`

> “Every input has a programmatically associated visible label (not placeholder-as-label);” — `samber__cc-skills__skills__frontend-design-deslop__references__accessibility.md`

> “explain what the feature is and prompt the first action,” — `samber__cc-skills__skills__frontend-design-deslop__references__components.md`

**better-design**

> “labels, captions, tags, table heads, or nav links at 15px or under set in capitals or small caps, or letter-spaced past ~0.03em” — `Moddingflow__better-design__skills__better-design__references__ai-slop.md`

> “meta strings joined by middle dots (A · B · C), arrows glued to link text” — `Moddingflow__better-design__skills__better-design__references__ai-slop.md`

> “Static status stays still; a single response to a status change; motion for real activity” — `Moddingflow__better-design__skills__better-design__references__ai-slop.md`

> “purple-to-blue gradients across buttons, text, and backgrounds; bright cyan/purple on dark;” — `Moddingflow__better-design__skills__better-design__references__ai-slop.md`

> “Keep the sets closed so every screen is built from the same parts:” — `Moddingflow__better-design__skills__better-design__SKILL.md`

> “Meet at least 4.5:1 for normal text and meaningful images of text, and 3:1 only for large” — `Moddingflow__better-design__skills__better-design__SKILL.md`

> “What specific fact would the user lose if this sentence disappeared?” — `Moddingflow__better-design__skills__better-design__references__ai-slop.md`

> “Every async content region needs an explicit loading state.” — `Moddingflow__better-design__skills__better-design__references__behavior-and-content.md`

> “The recommended 48dp target is not 44 CSS px. Check actual runtime and text settings.” — `Moddingflow__better-design__skills__better-design__references__platform-adapters.md`

> “shortlist three faces in it,” — `Moddingflow__better-design__skills__better-design__references__fonts.md`

**make-interfaces-feel-better**

> “Interactive elements should prefer a 44×44px hit area for touch or mobile contexts.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__SKILL.md`

> “Never let hit areas of two elements overlap.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__SKILL.md`

> “Keep borders that communicate structure or state: dividers, layout separators, and selected or focus states.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__SKILL.md`

> “When nesting rounded elements, the outer radius must equal the inner radius plus the padding between them” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__surfaces.md`

> “If padding is larger than `24px`, treat the layers as separate surfaces and choose each radius independently instead of forcing strict concentric math.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__surfaces.md`

> “use tabular-nums to make all digits equal width.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__typography.md`

> “Always use `0.96`. Never use a value smaller than `0.95`” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__SKILL.md`

> “Use one stroke weight per icon set on a surface.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__icons.md`

> “Selected or active state: active tab, toggled bookmark, liked heart” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__icons.md`

> “No custom animation on high-frequency interactions: the attention cost repeats on every trigger.” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__SKILL.md`

> “This should be your **default for short-to-medium text**” — `jakubkrehel__make-interfaces-feel-better__skills__make-interfaces-feel-better__typography.md`

**logo-design**

> “mark that works at 16 px and on a building, in one colour, for decades.” — `kaankiziltug__logo-design-skill__skills__logo-design__SKILL.md`

> “gradients or shadows used to rescue a weak form.” — `kaankiziltug__logo-design-skill__skills__logo-design__SKILL.md`

> “Near-miss angles, lumpy curves from too many anchors, inconsistent stroke weights.” — `kaankiziltug__logo-design-skill__skills__logo-design__SKILL.md`

> “Clip-art literalism (a tooth for a dentist, a house for real estate) or category clichés with no twist.” — `kaankiziltug__logo-design-skill__skills__logo-design__SKILL.md`

> “(typically 60–70 % of the container).” — `kaankiziltug__logo-design-skill__skills__logo-design__references__svg-construction.md`

**spotkit**

> “Placeholder bars, never words**, always short-over-long, never equal widths.” — `Devesh-Shirsath__spotkit__SKILL.md`

> “One stroke width and one stroke colour, everywhere.** Width 0.5, `--il-line`.” — `Devesh-Shirsath__spotkit__SKILL.md`

> “One thing carries the shadow.** Usually a floating element breaking past” — `Devesh-Shirsath__spotkit__SKILL.md`

> “It never touches structure — no accent panels, borders, or backgrounds.” — `Devesh-Shirsath__spotkit__references__theme.md`

## Deliberate departures from the skills

- **Touch targets are 48px**, not feel-better's 44px: better-design's Android rule is the stricter one.
- **Nested corners**: concentric only where both elements are rounded and the inset is 24px or less on both
  sides. Square plates (banner, Settings groups, key box) hold rounded controls without corner math, and a corner
  cut off by a scrolling area isn't "nested".
- **The map's search field** keeps the search-bar pattern (placeholder plus a spoken name, no visible label), as
  in map apps. Every other field has a visible label.
- **Monospace for API keys** (system font) as a third face, so similar characters differ.
- **Widget text** uses Android's condensed system face (`sans-serif-condensed`): custom fonts in home-screen
  widget layouts can't be checked without a phone. The drawn part of the widget uses the bundled fonts.
- **Map station labels** stay in the map server's Noto Sans: the map can only use the tile server's fonts.
- **Widget corners**: the widget's own shape uses 16dp, but Android 12 and later clip widgets to the launcher's
  radius, which can be larger. The light widget keeps a 1dp outline: native shapes have no ring shadow.
- **Scenes**: no gradient on the panel and no fade mask (this design has no gradients). The floating card's icon
  is the app's own filled train glyph (the widget's), not a Phosphor icon, so the app keeps one icon family.
- **Trains keep gliding on the map with reduced motion on**: it shows real movement, it isn't decoration.

## Checks

```
node tools/verify-design.mjs --skills <folder with the skill files> --snapshot <copy before the redesign> --manifest changes.json
node tools/verify-design.mjs --selftest
```

The first runs the checks that need no browser: tokens, contrast of every token pair and of ink on every line
colour, values shared between the web screens, widgets and shell, the type scale, radii and letter case, motion,
copy, inline styles, focus and labels, the logo's geometry, the scenes, these quotes, the token tables above, file
encoding, and that every changed file is listed with a reason. The second breaks each check on purpose and fails
unless the check reports the breakage.

`tools/ui-audit.js` runs in a browser on the dev server (`node tools/serve.mjs`, then `import('/__audit.js')` in
the page). It checks what is actually drawn on every screen in both themes: fonts, sizes, radii and nested
corners, hit areas and overlaps, contrast against the real background, control edges, icon sizes and strokes,
shadows, motion, wrapping, pressed and selected states, labels, empty states, copy, list rows, placeholder rows
while loading, and the logo at 16px. `selftest()` breaks each of those on purpose.

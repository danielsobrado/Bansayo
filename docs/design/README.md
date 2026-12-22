# Bansayo design system: Graphite + Steel Blue

A quiet, technical interface: graphite surfaces, one steel-blue accent for actions and selection,
semantic colours only for state, and a separate palette for data visualization. No purple, no
gradients, no glass or blur, no glow.

## Tokens: one source, generated everywhere

`design/tokens.yaml` is the only place colours and interface sizes are defined.

```
node scripts/design-tokens.mjs          # regenerate after editing the YAML
node scripts/design-tokens.mjs --check  # exit 1 if a generated file is stale
```

| Generated file | Used by |
| --- | --- |
| `apps/desktop/src/styles/tokens.css` | CSS custom properties (`--surface-1`, `--accent`, `--viz-optical`…), themes, density |
| `apps/desktop/src/styles/tokens.ts` | `COLORS`, `VIZ`, `RENDER`, `QUALITY` for canvas and three.js code |
| `apps/android/.../res/values/bansayo_colors.xml` | `@color/bansayo_*` in `themes.xml` |
| `apps/android/.../DesignTokens.kt` | `DesignTokens.Colors` / `DesignTokens.Viz`, wrapped by `Palette` in `Ui.kt` |
| `apps/vr/scripts/design_tokens.gd` | `DesignTokens.INK_1`, `DesignTokens.VIZ_LEFT`… in GDScript |

Never edit the generated files. An alias value (`"=success"`) points at another token of the
same theme, so a theme that overrides the target is followed automatically.

Themes: `graphite` (default), `onyx` (neutral black) and `silver` (light). They are chosen in the
menu bar; `onyx` and `silver` only override what differs.

## Palette (graphite)

| Role | Token | Value |
| --- | --- | --- |
| Application background | `surface-0` | `#0D1117` |
| Panels, cards | `surface-1` | `#161B22` |
| Menus, toolbars, dialogs | `surface-2` | `#212832` |
| Hovered surface | `surface-3` | `#29323E` |
| Selected item | `surface-selected` | `#202F41` |
| Border / divider | `line` / `line-subtle` | `#364150` / `#28313C` |
| Primary (steel blue) | `accent` / `-hover` / `-pressed` | `#6899C9` / `#80ADD8` / `#5685B5` |
| Text on primary | `on-accent` | `#0D1117` |
| Text | `ink-1` / `ink-2` / `ink-3` / `ink-muted` | `#E6EDF3` / `#C3CCD6` / `#9BA7B5` / `#8491A1` |
| Focus ring | `focus` | `#80ADD8` |
| Success / warning / error | `success` / `warning` / `error` | `#4CB583` / `#E89A50` / `#E57373` |

## Components (`apps/desktop/src/styles/components.css`)

**Buttons.** One primary action per section.

| Variant | Markup | Look |
| --- | --- | --- |
| Primary | `<Button variant="primary">`, `button.primary`, `a.link-button.primary` | steel fill, dark text |
| Secondary (default) | `<button>`, `a.link-button` | elevated surface, border |
| Tertiary | `variant="tertiary"` | text only, surface on hover |
| Destructive | `variant="danger"` | error text and border on a muted red background |

A disabled action stays visible and says why next to it (`.unavailable-note`), e.g. *Create
athlete* while the engine is offline. Navigation that looks like an action uses
`a.link-button` (e.g. *Workout builder* with the workflow icon), never a bare underlined link.

**Navigation.** Inactive items are `ink-3`; hover is `surface-3`; the current item gets
`surface-selected`, steel text and icon, and a 2 px indicator (left on the rail, bottom on tabs).

**States.** `.tone[data-tone=info|success|warning|error]` gives a muted background, a coloured
edge, an icon and words. Colour is never the only signal. The engine banner uses it: warning when
disconnected (with *Retry now*), info while connecting.

**Forms.** `.form-narrow` caps width at 640 px; `.form-actions` holds the buttons;
`.field-error` shows validation directly below.

**Focus.** Every focusable element shows a 2 px `focus` outline on keyboard focus.

## Data visualization

Separate from the interface accent, identical on every platform:

| Meaning | Token | Value |
| --- | --- | --- |
| Optical | `viz-optical` | `#6899C9` |
| IMU | `viz-imu` | `#E89A50` |
| Fused | `viz-fused` | `#4CB583` |
| Reference / ghost | `viz-reference` | `#A7B2BF` |
| Left / right / centre line | `viz-left` / `viz-right` / `viz-center` | `#80ADD8` / `#D98C68` / `#C3CCD6` |
| Invalid / unavailable | `viz-invalid` / `viz-unavailable` | `#E57373` / `#64748B` |
| Axes X / Y / Z | `viz-axis-x/y/z` | `#E07A7A` / `#6BBF8E` / `#6899C9` |
| Magnitude ramp | `viz-heat-0..2` | steel, dark to light |
| Error vs tolerance | `viz-error-0..2` | green, orange, red |

When series overlap, add line style, markers or labels as well: predicted values are dashed and
translucent, inferred segments dotted. In the workout builder, nodes are neutral and the
selected node gets a steel border. Inputs are hollow handles, outputs filled.

## 3D rendering

Parameters live under `render:` and `quality:` in the token file (`RENDER`, `QUALITY` in TS).

- **Quality profiles**: Performance, Balanced (default) and High, chosen in the menu bar. They cap
  the pixel ratio at 1, 1.5 and 2 and turn antialiasing off for Performance. A pixel-ratio change
  applies at once; antialiasing applies the next time a 3D view opens.
- **Lighting**: ambient, key and a rear fill light, with the token intensities; skeleton surfaces
  use the token roughness and metalness.
- **Floor grid** (`viewport/FloorGrid.ts`): one shader quad in metres, with 25 cm minor and 1 m
  major lines anti-aliased in screen space. Minor lines fade before they crowd together. The X axis
  is red and the depth axis green, and the grid fades between 6 and 22 m from the camera.
- **Confidence** (Confidence mode): each tracked segment's opacity follows the confidence the
  engine reports, from `confidence-min-opacity` (0.25) at zero up to opaque, on top of the
  high/moderate/low colour. Unknown confidence stays opaque in the "unknown" colour; no value is
  invented. Inferred segments keep their own dashed, translucent style.
- **Trajectories**: hand and foot ribbons cover the last `trail-seconds` (1.5 s) of pose time.
  Color runs from soft blue at 0 m/s to light pastel blue at 4 m/s and above.
  Speed comes from consecutive pose samples. Each sample's alpha eases to zero with age.
  Trail density follows the quality profile's `trail-samples` (60 / 120 / 240 across the
  window): faster input is thinned to that spacing rather than cut short, and the newest sample
  always moves with the limb.
- **Reference ghost**: the stored reference posture is drawn as 3 px screen-width lines in the
  reference colour at `ghost-opacity` (0.5), aligned to the live pelvis.
- **Camera rays and residuals** (`engine/viewRays.ts`, `viewport/TriangulationRays.ts`): drawn
  in Reprojection mode with Cameras on, and in the Cameras workspace. Each ray runs from a camera
  centre to its closest approach to the triangulated landmark: used views steel, rejected red,
  other views grey. A short orange segment then closes the gap to the landmark. Rays come from the
  engine's solver views (`view_diagnostics`) when it reports them. Otherwise they are rebuilt from
  that camera's fresh 2D detection and calibrated intrinsics, only when the preview matches the
  reconstruction's schema and image size and is within 40 ms. The residual shows geometric
  disagreement, not ground truth. The optical laboratory uses the same code. The landmark
  inspector lists each camera's *ray gap*: the ray's distance to the landmark in mm and the
  reprojection residual in px, so a residual too small to see in 3D still reads as a number.
- **IMU sensors** (`viewport/ImuMarkers.ts`, Sensor fusion mode): a small box on each assigned
  segment, orange while the device is tracking and grey otherwise. With a valid mounting profile
  (the engine sends `q_sensor_from_segment` in the calibration summary) the box takes the
  sensor's own orientation; without one it follows the segment frame and has a dashed outline.
- **Frame cost**: Studio shows the mean CPU time per draw and the frame rate; hover for the 95th
  percentile and the median GPU time (`EXT_disjoint_timer_query_webgl2`; "unavailable" where the
  browser hides it). `node scripts/bench-viewport.mjs <base-url> [seconds] [runs]`, run from
  `apps/desktop`, measures every profile in four scenarios (anatomical, sensor fusion,
  reprojection with cameras, trajectories) with vsync off, repeats each run, and names the GPU.
  GPU time follows the GPU's clock state, so compare it only between runs in the same mode. At
  the display rate the GPU idles at low clocks and reads steadily higher (about 2.8 ms at High on
  an RTX 4080, 144 Hz). Uncapped it reads about 0.1 ms, but some runs jump to 7–30 ms while CPU
  time stays at 0.2–0.3 ms.
- **Real hardware**: [`rendering-hardware-acceptance.md`](../validation/protocols/rendering-hardware-acceptance.md) is the
  procedure for checking rays, IMU boxes and frame cost on the physical rig.

## Checks

`apps/desktop/src/styles/designTokens.test.ts` (part of `npx vitest run`) fails when:

- a generated file is stale;
- any theme misses a contrast pair listed under `contrast:` in the YAML (WCAG AA 4.5:1 for text, 3:1 for focus and boundaries);
- any token's hue is purple (255–330°);
- a desktop component hardcodes a colour (`#hex`, `rgb()`, `oklch()`, `0xRRGGBB`). For a justified exception, add `design-tokens: allow` and a reason on that line (e.g. the QR code's white quiet zone).

Visual regression: `node apps/desktop/scripts/capture-screens.mjs <base-url> <out-dir>` captures
every workspace at 1600×900, connected and with the engine blocked. The reference sets are in
`docs/design/screens/before` (pre-redesign) and `docs/design/screens/after`.

## Not covered

- The Android app and the VR panels use the tokens, but they were checked only by compiling,
  by unit tests and by headless Godot smoke tests, not on a phone or a headset.
- The VR training-room environment (walls, lighting) keeps its scene colours; only UI, pose and
  overlay colours come from the tokens.
- Desktop CSS modules still carry some literal sizes; only colours are enforced.

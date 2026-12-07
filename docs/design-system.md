---

name: "Harness Sketchpad"
description: "A calm, dark-mode node-graph design system built around semantic color coding and progressive disclosure for AI harness engineering."
---

## Overview

Harness Sketchpad is an engineering workspace for designing, inspecting, and navigating AI agent harnesses and their surrounding deterministic infrastructure. The system prioritizes signal over chrome: at the shallowest zoom or top-level view, nodes expose only their identity, semantic category color, and sub-graph depth; details, ports, and configuration live behind deliberate drill-down and on-demand inspection.

The visual language is **Calm Technical Minimalism** on a warm charcoal canvas—avoiding neon glows, heavy drop shadows, and dense multi-column clutter.

## Colors

The palette pairs a warm charcoal ground with five restrained, high-signal semantic hues that encode node responsibility at a glance. Color is never decorative: every colored dot, border tint, or badge maps strictly to one infrastructure role, and is always paired with a text label or icon.

- **Teal (`primary` / `node-orchestrator`):** Deterministic orchestrators, session routers, gates, and control-flow loops.
- **Terracotta (`secondary` / `node-agent`):** Stochastic intelligence—agent loops, planners, and LLM inference nodes.
- **Ochre (`tertiary` / `node-state`):** Persistent state, context artifacts, feature lists, and progress logs.
- **Cobalt (`node-execution`):** Sandboxed execution environments, browser checks, and external tool runtimes.
- **Neutral (`outline` / `node-entry`):** System boundaries—triggers, inputs, and final outputs.

```yaml
colors:
  primary: "#6FD8C8"
  on-primary: "#003731"
  primary-container: "#30A193"
  on-primary-container: "#002C27"
  secondary: "#FFB4A1"
  on-secondary: "#5D1805"
  secondary-container: "#7F301B"
  on-secondary-container: "#FFDAD2"
  tertiary: "#E7C268"
  on-tertiary: "#3E2E00"
  tertiary-container: "#AD8D39"
  on-tertiary-container: "#322400"
  error: "#FFB4AB"
  on-error: "#690005"
  error-container: "#93000A"
  on-error-container: "#FFDAD6"
  background: "#141312"
  on-background: "#E6E1DF"
  surface: "#141312"
  surface-dim: "#0F0E0D"
  surface-bright: "#3A3938"
  surface-container-lowest: "#0F0E0D"
  surface-container-low: "#1C1B1A"
  surface-container: "#211F1E"
  surface-container-high: "#2B2A28"
  surface-container-highest: "#363433"
  on-surface: "#E6E1DF"
  surface-variant: "#3D4947"
  on-surface-variant: "#BCC9C6"
  outline: "#879390"
  outline-variant: "#3D4947"
  inverse-surface: "#E6E1DF"
  inverse-on-surface: "#32302F"
  inverse-primary: "#006A60"
  node-orchestrator: "#2A9D8F"
  node-orchestrator-tint: "#132926"
  node-agent: "#E07A5F"
  node-agent-tint: "#2E1A15"
  node-state: "#E9C46A"
  node-state-tint: "#2B2413"
  node-execution: "#6B9BF2"
  node-execution-tint: "#162033"
  node-entry: "#A8A4A0"
  node-entry-tint: "#252423"
```

## Typography

A three-role technical pairing keeps graph labels scannable at any zoom level: **Geist** for crisp node titles and workspace headers, **Outfit** for readable summaries and inspector descriptions, and **Geist Mono** for port identifiers, file paths, zoom percentages, and sub-graph counts.

```yaml
typography:
  display-lg:
    fontFamily: "Geist"
    fontSize: 36px
    fontWeight: 600
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Geist"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Geist"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Geist"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  title-sm:
    fontFamily: "Geist"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  body-md:
    fontFamily: "Outfit"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Outfit"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Outfit"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Outfit"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.3px
  mono-md:
    fontFamily: "Geist Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Geist Mono"
    fontSize: 11px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

The workspace is **canvas-first**: the infinite React Flow graph occupies the full viewport, with a slim `52px` left icon rail for on-demand building-block drawers, a floating top breadcrumb/depth bar, and a `340px` slide-over inspector opened by an explicit edit action. A strict `4px` base grid (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`) governs node padding and floating chrome.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 16px
```

## Elevation & Depth

Hierarchy relies on **tonal surface stepping and 1px low-contrast outlines** rather than heavy drop shadows. The canvas sits at `surface-dim` (`#0F0E0D`) or `surface` (`#141312`), collapsed nodes sit at `surface-container` (`#211F1E`), nested sub-graph containers sit at `surface-container-low` (`#1C1B1A`), and floating bars or selected inspectors step up to `surface-container-high` (`#2B2A28`) with a `1px` `outline-variant` border.

## Shapes

Nodes use a crisp `8px` radius (`DEFAULT`) to feel engineered and modular, while sub-graph group containers step up to `12px` (`md`) and floating canvas pills (breadcrumbs, zoom controls, role chips) use `full` (`9999px`) or `8px` depending on density.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp and mechanical. Hovering a node reveals its ports within `100ms`; drilling into a sub-graph or opening the slide-over inspector settles in `200ms` with a decelerating curve. Nothing pulses or loops decoratively on the canvas.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Concise, architectural, and direct. Nodes state _what they are_ and _what they own_ in 3–8 words—never full paragraphs on the canvas.
- **Capitalisation:** Sentence case for node titles, summaries, and inspector labels; `UPPERCASE` with wide tracking only for 11px role eyebrows when paired with a color dot.
- **Progressive Disclosure:** At shallow depth, hide internal port names, JSON schemas, and file paths. Reveal ports on hover/selection, and reveal internal sub-nodes only when the user drills into a sub-graph.

## Progressive Disclosure & Drill-Down Rules

1. **Depth 0 (Shallow Overview):** At low zoom, idle nodes show only their icon and name. Role, responsibility summary, and subharness details return on hover, selection, or zoom-in.
2. **Depth 1+ (Sub-Graph Drill-In):** Drilling into a sub-graph swaps the canvas to its internal nodes and updates the top breadcrumb trail (`Harness Root / Coding Loop`) for one-click return.
3. **On-Demand Port & Context Inspection:** Hover, select, or start a connection to expose typed ports. Selection does not open the inspector. Double-click, `Enter`, or **Edit selection** opens it; closing it keeps the selection.
4. **Edge Semantics:** Forward deterministic transitions use solid `2px` curves colored by the source role; iterative loop-back cycles use dashed terracotta curves; passive context/state reads use fine dashed ochre curves.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Breadcrumb** → `@components/breadcrumb.html` — `breadcrumb-standard`, `breadcrumb-with-icon`
- **Button** → `@components/button.html` — `button-primary`, `button-secondary`, `button-primary-disabled`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-filter-active`, `chip-filter-state`, `chip-input`, `chip-with-icon`
- **Drawer** → `@components/drawer.html` — `drawer-left`, `drawer-right`
- **Edge Connector** → `@components/edge-connector.html` — `edge-connector-default`, `edge-connector-loop`, `edge-connector-state`
- **Node States** → `@components/node-states.html` — `node-states-default`

## How the app applies this

The sections above are the source design. This section records how Harness Sketchpad implements it and where it adapts it.

### Roles

Every block in `packages/core/src/catalog/data/blocks.json` has a `role`. The library still groups blocks by their 14 functional groups, but colour comes only from the role.

| Role           | Token                 | Blocks                                                                                                         |
| -------------- | --------------------- | -------------------------------------------------------------------------------------------------------------- |
| `orchestrator` | `--role-orchestrator` | Routing, workflows, branching and loops, gates, policy and permissions, contracts, lifecycle, evaluation runs  |
| `agent`        | `--role-agent`        | Models, agent loops, planners, workers, critics, LLM graders, model gateways, external agents, harness editors |
| `state`        | `--role-state`        | Prompts, skills and instructions, context engineering, memory and stores, traces, metrics, audit and records   |
| `execution`    | `--role-execution`    | Tools and dispatch, sandboxes and environments, MCP, APIs, gateways, registries, hooks                         |
| `entry`        | `--role-entry`        | Triggers, human input, review queues, outputs, subharness interface nodes. Shown as "Boundary".                |

### Tokens

`packages/app/src/styles.css` defines the palette as CSS variables:

- Surfaces: `--canvas` (surface-dim), `--bg` (surface), `--node` (surface-container), `--sunken` (surface-container-low), `--panel` (surface-container-high), `--raised` (surface-container-highest).
- Lines: `--line` (outline-variant) and `--outline`.
- Text: `--text`, `--muted` (on-surface-variant) and `--faint` (outline).
- Primary: `--accent`.
- Roles: `--role-*` and `--role-*-tint`.

Fonts are self-hosted (latin and latin-ext only), because the app makes no network calls.

### Adaptations

- **Light theme.** The design is dark-only. The app also has a light variant of the same palette: a warm paper ground, with deeper role hues for contrast.
- **Node header.** A Lucide outline icon sits beside the label. Shape represents the block's function; colour and tint represent its role. The eyebrow spells out the role and, for a renamed node, its block type (for example "Agent · Critic / Reviewer"). Keep the role readable without colour.
- **Icon families.** Reuse the same shape on the canvas, in the library, and in the inspector, including shared components and needs. Use a database cylinder for storage, a circuit brain for models, a robot for agents, a checklist for quality gates, a person with a check for approvals, and a shield for policy. A folded group uses a neutral stack rather than taking on a block role. The app maps stable catalog IDs to these families in `packages/app/src/lib/block-icons.ts`; no icon data is saved to projects.
- **Edges.** The four edge kinds map onto the edge semantics:
  - `flow`: solid, source-role colour.
  - `control`: long dashes, source-role colour.
  - `data`: fine dashes, source-role colour (ochre when read from state).
  - `feedback`: dashed terracotta.
  - Semantic relations are dotted in `--outline`.
- **Line tidiness.** These go beyond the source design:
  - Lines are orthogonal with 10px rounded corners by default. Curved is a per-viewer option.
  - A hovered or selected node keeps its edges at full strength and dims the rest to 20%.
  - Edge labels show only for edges in focus, for the selected edge, or at 75% zoom and above.
  - Connections that run backwards take a lane around the graph instead of cutting through it.
- **Ports and local actions.** Ports are hidden until a node is hovered or selected, or a connection is being drawn. While hidden, handles keep their relative order along the node edge. A selected output gets a `+` to add a compatible block; a selected connection gets a `+` to insert a block compatible with both ends. These use the same search picker as **Add block** and commit one undoable edit. Connection endpoints can be reconnected by dragging; invalid drops preserve the original edge and explain the mismatch near the port.
- **Sticker sheets.** The component files in `components/` were not part of the handoff. Components were built from this description.

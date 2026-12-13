---
name: Manara Geospatial Portal
description: Design system for the Saudi Places of Worship Map and OSM Data Quality Workspace
colors:
  primary: "#93e6c1"
  secondary: "#88c9de"
  accent: "#a3e998"
  warn: "#f7c480"
  danger: "#ff9385"
  text-primary: "#f3f6ec"
  text-muted: "#aec2bc"
  bg-dark: "#0c191a"
  panel-bg: "#122324"
  panel-border: "#294140"
typography:
  display:
    fontFamily: "Cairo Variable, system-ui, -apple-system, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.2
  headline:
    fontFamily: "Cairo Variable, system-ui, -apple-system, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Cairo Variable, system-ui, -apple-system, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "4px"
  md: "8px"
  lg: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.bg-dark}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  card-panel:
    backgroundColor: "{colors.panel-bg}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "16px"
---

# Design System

## Overview

Manara uses a dark green map workspace and a matching set of Arabic and English public pages. The minaret mark, contour illustration and high-contrast Cairo type connect the two. Shared values live in `frontend/src/styles/identity.css`.

## Color and typography

- Mint is the main action and selection color. Use dark ink on mint buttons.
- Warm gold marks the review target. Pair priority colors with written labels in the task detail.
- Solid panels keep text legible over satellite imagery. Use the lighter surface for nested cards, tables and controls.
- Use self-hosted Cairo Variable for Arabic and Latin. Reserve monospace for geographic coordinates, keyboard hints and OSM identifiers. Isolate mixed-direction names and IDs with `bdi` or `dir="auto"`.

## Layout

- The primary navigation is shared at build time. On narrow screens, show map workspaces below the brand row and move links to the public pages into the More menu.
- Keep the map centre, attribution and zoom buttons clear of the inspector. A desktop panel reserves its width in the layout. Phones use a bottom sheet and a separate map area.
- In review mode show the selection, reasons, nearby mapped places, decision controls and upcoming items in that order. Keep the area filter anchored when the map moves. Hide private sources until the session confirms access.
- Use logical properties for mirrored layouts. Keep the standard map inspector on the right to leave room for map controls.
- Public pages use a contour illustration behind the heading and a short introduction. Provide direct links back to the map and review queue.

## Interaction

Maintain visible keyboard focus, readable contrast and a reduced-motion path. Keep filters separate from action shortcuts. A failed server-side decision leaves the task available for another attempt.

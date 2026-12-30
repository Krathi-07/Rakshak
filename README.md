# Rakshak

A mobile-first campus evacuation map that checks assembly points and calculates routes in plain HTML, CSS, and JavaScript with no build step.

**Live app:** https://krathi-07.github.io/Rakshak/

> **Notice:** This project currently uses **test data and placeholder limits**. It is not ready for real emergency use.

## Problem and Solution

**Problem:** Typical campus evacuation plans are not verified against measurements. Assembly points are often picked without checking their clearance from buildings, flood zones, or crowd capacity, and fixed evacuation routes fail when a path is blocked.

**Solution:** Rakshak loads campus geometry and configurable safety limits directly in the browser, evaluates each assembly point across three hazard modes (**Normal**, **Earthquake**, and **Flood**), assigns people from exits to reachable assembly points within capacity, and recalculates routes around blocked paths and hazard-weighted segments.

## Features and How to Use Them

- **Campus Map:** Displays buildings, exits, assembly areas, assembly points, paths, and flood zones (when present in the map data) on a Leaflet map using OpenStreetMap tiles. Tap a feature to see its name or verdict.
- **Hazard Modes (`Normal`, `Earthquake`, `Flood`):** Use the three large buttons along the bottom bar. Switching modes re-runs the safety checks and recalculates the active route using that mode's risk weights and flood-zone rules.
- **Safety Check Panel:** Lists each assembly point with its verdict (**Safe**, **Caution**, or **Unsafe**), colour-coded map marker (green, amber, or red), plain-language reasons, nearest building distance, safety margin, assigned headcount, and capacity. Tap a row to pan to that point on the map. Use **Hide** / **Show** to collapse or expand the list.
- **Routing (`My location` and `Set start`):**
  - Tap **My location** to track live GPS position in the browser (tap **Stop GPS** to turn tracking off).
  - Tap **Set start** and tap anywhere on the map to place a start point manually.
  - The **Route** panel shows the destination name, total distance, risk level (`low`, `medium`, or `high`), and any warnings. If your start point is more than 30 m from any mapped path, it shows **"You are far from any mapped path"**. If no assembly point is reachable, it shows **"No route found"**.
- **Blocking Paths:** Tap any path on the map to mark it blocked (shown as a dashed red line). Tap it again to unblock it, or tap **Unblock all** in the **Route** panel. The route updates immediately on any mode, start, or block change.
- **Raw vs Corrected Switch:** Toggle **Raw vs corrected** to **On** to compare `data/raw_points.geojson` against matching campus points (matched by `properties.id`). Each raw point is drawn as a hollow purple dot connected by a dashed line to its matching campus point, with its offset in metres and the average offset listed below. If no raw file exists or no points match, the panel displays **"No raw points yet"**.
  - For testing with sample data, open the app with `?sample` in the URL (for example, `https://krathi-07.github.io/Rakshak/?sample`). This loads `data/raw_points.sample.geojson` and displays **"SAMPLE - not survey results"**.
- **Safety Audit (`Safety audit` link):** Opens `audit.html`, a printable page formatted for both phones and A4 paper. It shows today's date, the test-data notice, one safety-check table per mode, group assignment tables from `assignGroups` (showing **"Not placed"** when people cannot be assigned), the config limits used, and a large **Print** button that hides itself when printing.
- **Offline Support and Installability:**
  - `manifest.json` allows installing Rakshak to a phone home screen in standalone mode using relative paths.
  - `sw.js` caches the app shell, CSS, JavaScript (including `js/engine.js` and `js/audit.js`), `data/campus.geojson`, `data/config.json`, `data/raw_points.sample.geojson`, Leaflet, and Turf.js using a network-first strategy with cache fallback.
  - OpenStreetMap tiles are **not** cached. When offline, an **Offline** badge appears in the top bar and the campus buildings, paths, points, safety checks, and routes remain visible on a plain light background.

## How to Run Locally

Because the app uses `fetch()` to load local GeoJSON and JSON files (and registers a service worker), serve the folder over HTTP rather than opening `index.html` directly as a file:

1. Open the repository folder in **VS Code**.
2. Install the **Live Server** extension if you do not already have it.
3. Right-click `index.html` and select **Open with Live Server**.
4. The app opens in your browser at the local address shown by Live Server. Use your browser's device toolbar to preview phone sizing.

## Folder Layout

```text
Rakshak/
├── index.html                    # Main mobile-first map app
├── audit.html                    # Printable safety audit report
├── manifest.json                 # Web app manifest for phone install
├── sw.js                         # Service worker (network-first cache)
├── README.md                     # Project documentation
├── css/
│   └── style.css                 # App layout, high-contrast controls, offline map background
├── js/
│   ├── ui.js                     # Map rendering, mode/start/block controls, raw comparison, SW registration
│   ├── engine.js                 # Validation, path graph, safety verdicts, routing, group assignment
│   └── audit.js                  # Audit table and group plan rendering
└── data/
    ├── campus.geojson            # Campus buildings, exit, assembly area/point, and path
    ├── config.json               # Safety thresholds and mode-specific risk weights
    └── raw_points.sample.geojson # Sample raw points for ?sample testing only
```

## CORS Survey Workflow (PENDING)

**Status: PENDING** — Real survey results have not been added to this repository yet (`data/raw_points.geojson` is not present).

The planned workflow is to collect raw GNSS observations on a phone in RINEX format, combine them with a CORS reference file, and post-process them in RTKLIB before replacing the test points in `data/campus.geojson` and placing the unprocessed points in `data/raw_points.geojson` for comparison via the **Raw vs corrected** switch.

## Current Limitations

- `data/campus.geojson` currently contains only a single **test assembly point**, its matching **test assembly area**, and a single **test path**, along with two buildings and one exit.
- `data/config.json` uses **placeholder limits** (distance threshold, outline error, space per person, and risk weights) that have not been verified against campus standards.
- Only **sample raw points** (`data/raw_points.sample.geojson`) exist for testing the comparison switch; no real survey file (`data/raw_points.geojson`) is included yet.
- **No flood zones** have been mapped in `data/campus.geojson` yet, so flood-zone checks do not currently trigger on the test campus data.
- Base map tiles require an internet connection and are not cached for offline use.

## Tools Used

- **Claude** — guidance and prompts
- **Antigravity with Gemini** — code
- **Leaflet** — interactive map display
- **Turf.js** — geometry and distance calculations used by the safety engine
- **OpenStreetMap** — base map tiles
- **geojson.io** — GeoJSON editing and inspection
- **GitHub Pages** — static hosting

## Team

- **Krathika** — app and delivery
- **Deepak** — safety engine
- **Saloni** — survey

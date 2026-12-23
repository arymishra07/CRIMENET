# Map Tiles Setup Guide

This document explains how to build or download a self-hosted PMTiles basemap for CrimeNet's Command Map, enabling fully **offline and air-gapped** operation with no external tile server dependencies.

---

## Overview

CrimeNet's map uses:
- **MapLibre GL JS** for rendering
- **deck.gl** (via `MapboxOverlay`) for data layers
- **PMTiles** (Protomaps format) for self-hosted vector tiles
- **OpenStreetMap** data (ODbL licence — attribution required)

Tile URL is configured via `NEXT_PUBLIC_MAP_TILES_URL`. Fonts and sprites are served from `/public/tiles/fonts/` and `/public/tiles/sprites/`.

---

## ⚠️ India Boundary Compliance

> **Read before deploying any basemap with India boundaries.**

OpenStreetMap's depiction of India's international boundaries may not match the **Survey of India (SOI)** / **DGPS** approved maps, particularly for:
- Jammu & Kashmir (Line of Control)
- Arunachal Pradesh
- Aksai Chin
- The maritime Exclusive Economic Zone

**Requirements under Indian law (Maps and Surveys Act, 1961; IT Act 2000 §66A/66F):**

1. Obtain boundary shapefiles from [Survey of India](https://www.surveyofindia.gov.in) or the National Remote Sensing Centre (NRSC).
2. Load SOI-compliant boundaries as a GeoJSON layer via `/api/map/jurisdictions` (served by your GIS team).
3. The `india-boundary-override` layer in `map-style.ts` is a placeholder — set its `visibility` to `'visible'` once SOI data is loaded.
4. Consult your legal team before making the basemap accessible to external parties.

---

## Option A: Download a Pre-Built India Extract

Protomaps provides free, ready-to-use PMTiles extracts from OSM data.

```bash
# Install the pmtiles CLI
npm install -g pmtiles

# Download the India extract from Protomaps (OSM data, ODbL)
curl -L "https://build.protomaps.com/20240101.pmtiles" -o india.pmtiles

# Or download just the India bounding box using osmium:
# bbox: 68.1766451354, 7.96553477623, 97.4025614766, 35.4940095078
pmtiles extract india.pmtiles india-clipped.pmtiles \
  --bbox="68.1766,7.9655,97.4026,35.4941"

# Move to the public directory so Next.js serves it
mv india-clipped.pmtiles client/public/tiles/india.pmtiles
```

Set in `.env.local`:
```
NEXT_PUBLIC_MAP_TILES_URL=/tiles/india.pmtiles
```

---

## Option B: Build from OSM Data (Full Control)

This approach lets you filter OSM data and bake in SOI-corrected boundaries.

### 1. Download OSM data for India

```bash
# From Geofabrik mirror (more stable than planet.osm.bz2)
wget https://download.geofabrik.de/asia/india-latest.osm.pbf
```

### 2. Install Tilemaker

```bash
# Linux/macOS
curl -L https://github.com/systemed/tilemaker/releases/latest/download/tilemaker-ubuntu-latest.zip -o tilemaker.zip
unzip tilemaker.zip

# Windows: download from GitHub Releases
```

### 3. Build vector tiles

```bash
tilemaker \
  --input india-latest.osm.pbf \
  --output india.mbtiles \
  --config config-openmaptiles.json \
  --process process-openmaptiles.lua

# Convert MBTiles → PMTiles
pmtiles convert india.mbtiles india.pmtiles
```

### 4. Validate

```bash
pmtiles show india.pmtiles
pmtiles verify india.pmtiles
```

### 5. Deploy

```bash
cp india.pmtiles client/public/tiles/india.pmtiles
```

---

## Option C: Deploy a PMTiles HTTP Server (multi-user)

For production deployments where the PMTiles file is too large for Next.js `/public/`:

```bash
# Using go-pmtiles server
go-pmtiles serve /data/tiles --cors "*"

# Or caddy + pmtiles module
# Or serve from S3-compatible storage (Cloudflare R2, MinIO)
```

Set in your deployment environment:
```
NEXT_PUBLIC_MAP_TILES_URL=pmtiles://http://your-internal-server/tiles/india.pmtiles
NEXT_PUBLIC_IN_BOUNDARY_HOSTS=your-internal-server
```

> For air-gapped deployments, use an internal HTTP server on your LAN.

---

## Fonts and Sprites (Required)

MapLibre needs fonts (for place labels) and sprites (for icons). These must be self-hosted.

### Fonts

```bash
# Download the Noto Sans font stack from OpenMapTiles
curl -L https://github.com/openmaptiles/fonts/releases/latest/download/noto-sans.zip -o fonts.zip
unzip fonts.zip -d client/public/tiles/fonts/
# Result: client/public/tiles/fonts/Noto Sans Regular/0-255.pbf, etc.
```

### Sprites

```bash
# Download the OpenMapTiles sprite sheet
curl -L https://github.com/openmaptiles/maptiler-basic-gl-style/raw/master/sprites/sprites.png \
  -o client/public/tiles/sprites/sprites.png
curl -L https://github.com/openmaptiles/maptiler-basic-gl-style/raw/master/sprites/sprites.json \
  -o client/public/tiles/sprites/sprites.json
```

The style spec references `/tiles/sprites/sprites` and `/tiles/fonts/{fontstack}/{range}.pbf` — both served from Next.js `/public/tiles/`.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `NEXT_PUBLIC_MAP_TILES_URL` | `/tiles/india.pmtiles` | Path or URL to the PMTiles file |
| `NEXT_PUBLIC_IN_BOUNDARY_HOSTS` | none | Your own hosts that may serve that file. A map file on any other host is not used, because its owner would see which places are looked at |
| `NEXT_PUBLIC_MAP_STYLE` | `dark` | `dark` \| `light` \| `grayscale` |
| `NEXT_PUBLIC_MAP_INITIAL_VIEW` | India centre (lat 21, lng 79, zoom 5) | JSON: `{"longitude":77.1,"latitude":28.7,"zoom":11,"bearing":0,"pitch":0}` — set to your station jurisdiction's centroid |

---

## Geocoder (Place Search)

The map toolbar's search bar calls `GET /api/map/geocode?q=...`.

For self-hosted geocoding, deploy one of:

| Option | Pros | Cons |
|---|---|---|
| **Nominatim** (OSM) | Free, full OSM data | Needs Postgres + OSM import (~40GB India) |
| **Photon** (Komoot) | Fast, lightweight | Read-only, no custom data |
| **Pelias** | Modular, supports custom sources | Complex setup |
| **Station gazetteer** (recommended) | Custom police station data, instant | Manual data entry |

For a minimal station gazetteer:

```sql
-- In your Postgres database:
CREATE TABLE map_place_gazetteer (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  type TEXT -- 'police_station' | 'landmark' | 'address'
);
```

Wire to `GET /api/map/geocode` in `server/src/routes/map.routes.ts`.

---

## Testing Offline Operation

Run the Playwright test to assert no external network calls:

```bash
# Start the Next.js dev server first:
cd client && bun run dev &

# Run the offline E2E test:
bunx playwright test e2e/map-offline.spec.ts
```

The test blocks all external hosts (Google, OSM tile servers, Mapbox, etc.) and asserts zero external requests are made when the map page loads.

---

## Attribution

OSM data is licenced under the **Open Database Licence (ODbL)**. Attribution is displayed in the map's bottom-right corner:

> Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL)

This is mandatory and must not be removed.

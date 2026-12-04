import type maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';

export const TERRARIUM_DEM_SOURCE_ID = 'aither-terrarium-dem';
export const TERRARIUM_DEM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const BUILDINGS_3D_LAYER_ID = 'aither-3d-buildings';

/**
 * Enable or disable real AWS Terrarium 3D terrain relief + OpenMapTiles extruded 3D
 * buildings (at zoom >= 13) on a live MapLibre map instance.
 *
 * Safe to invoke repeatedly across style reloads (idempotent, fail-soft).
 */
export function applyMap3DTerrain(
  map: maplibregl.Map | null | undefined,
  enabled: boolean,
): boolean {
  if (!map) return false;
  try {
    if (!map.isStyleLoaded()) return false;
    if (enabled) {
      if (!map.getSource(TERRARIUM_DEM_SOURCE_ID)) {
        map.addSource(TERRARIUM_DEM_SOURCE_ID, {
          type: 'raster-dem',
          tiles: [TERRARIUM_DEM_TILE_URL],
          encoding: 'terrarium',
          tileSize: 256,
          maxzoom: 15,
          attribution: 'AWS Elevation Tiles (Terrarium)',
        });
      }
      map.setTerrain({ source: TERRARIUM_DEM_SOURCE_ID, exaggeration: 1.25 });

      if (map.getSource('openmaptiles') && !map.getLayer(BUILDINGS_3D_LAYER_ID)) {
        map.addLayer({
          id: BUILDINGS_3D_LAYER_ID,
          type: 'fill-extrusion',
          source: 'openmaptiles',
          'source-layer': 'building',
          minzoom: 13,
          paint: {
            'fill-extrusion-color': '#1b2433',
            'fill-extrusion-height': [
              'coalesce',
              ['get', 'render_height'],
              ['get', 'height'],
              12,
            ],
            'fill-extrusion-base': [
              'coalesce',
              ['get', 'render_min_height'],
              ['get', 'min_height'],
              0,
            ],
            'fill-extrusion-opacity': 0.78,
          },
        });
      } else if (map.getLayer(BUILDINGS_3D_LAYER_ID)) {
        map.setLayoutProperty(BUILDINGS_3D_LAYER_ID, 'visibility', 'visible');
      }
      return true;
    }

    map.setTerrain(null);
    if (map.getLayer(BUILDINGS_3D_LAYER_ID)) {
      map.setLayoutProperty(BUILDINGS_3D_LAYER_ID, 'visibility', 'none');
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * ShadowBroker's zero-config basemap uses OpenFreeMap vector styles.
 * Operators who configure CARTO_API_KEY keep the existing CARTO raster
 * basemap path. This avoids CARTO's unkeyed "API KEY REQUIRED" watermark
 * without taking the configured provider away from existing installs.
 */

export type BasemapTheme = 'dark' | 'light';

export const OPENFREEMAP_STYLE_URLS: Record<BasemapTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};

const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd'] as const;
const CARTO_RASTER_STYLE: Record<BasemapTheme, string> = {
  dark: 'dark_all',
  light: 'light_all',
};

export const OSM_ATTRIBUTION_HTML =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
export const CARTO_ATTRIBUTION_HTML =
  '<a href="https://carto.com/attribution" target="_blank" rel="noopener">CARTO</a>';
export const OPENFREEMAP_ATTRIBUTION_HTML =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>';

/** Tile URL templates for the optional CARTO raster style. */
export function cartoTileUrls(theme: BasemapTheme, cartoApiKey: string): string[] {
  const style = CARTO_RASTER_STYLE[theme];
  const key = cartoApiKey.trim();
  return CARTO_SUBDOMAINS.map(
    (s) =>
      `https://${s}.basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}@2x.png?key=${encodeURIComponent(key)}`,
  );
}

/**
 * Use OpenFreeMap by default. CARTO is retained as an opt-in compatibility
 * path when an operator has already configured CARTO_API_KEY.
 */
export function buildBasemapStyle(
  theme: BasemapTheme,
  cartoApiKey?: string | null,
): string | StyleSpecification {
  const key = (cartoApiKey || '').trim();
  if (!key) return OPENFREEMAP_STYLE_URLS[theme];

  const sourceId = `carto-${theme}`;
  return {
    version: 8,
    sources: {
      [sourceId]: {
        type: 'raster',
        tiles: cartoTileUrls(theme, key),
        tileSize: 256,
        attribution: `${OSM_ATTRIBUTION_HTML} ${CARTO_ATTRIBUTION_HTML}`,
      },
    },
    layers: [{ id: `${sourceId}-layer`, type: 'raster', source: sourceId, minzoom: 0, maxzoom: 22 }],
  };
}

export const darkStyle = buildBasemapStyle('dark');
export const lightStyle = buildBasemapStyle('light');

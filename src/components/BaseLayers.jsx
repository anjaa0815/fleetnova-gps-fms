import React, { useEffect, useState } from 'react';
import { LayersControl, LayerGroup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { useT } from '../i18n/LanguageContext.jsx';
import { organizationApi } from '../services/api.js';

const STORAGE_KEY = 'hutuch.baseMap';

// Free base maps the user can switch between (no API keys). Labels are translated.
const MAPS = [
  {
    id: 'street',
    label: 'Street map',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19
  },
  {
    id: 'satellite',
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics',
    maxZoom: 19
  },
  {
    id: 'terrain',
    label: 'Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: 'Map data &copy; OpenStreetMap contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
    maxZoom: 17
  },
  {
    id: 'hybrid',
    label: 'Satellite with labels',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    // street and place names drawn over the imagery
    overlayUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics',
    maxZoom: 19
  },
  {
    id: 'voyager',
    label: 'Detailed streets',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20
  },
  {
    id: 'esri-street',
    label: 'Esri streets',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors',
    maxZoom: 19
  },
  {
    id: 'esri-topo',
    label: 'Esri topographic',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri, HERE, Garmin, USGS, NGA',
    maxZoom: 19
  },
  {
    id: 'cycle',
    label: 'Cycling and roads',
    url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    attribution: '<a href="https://www.cyclosm.org">CyclOSM</a> | &copy; OpenStreetMap contributors',
    maxZoom: 20
  },
  {
    id: 'light',
    label: 'Light',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20
  },
  {
    id: 'dark',
    label: 'Dark',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20
  }
];

// MapTiler maps need the organization's own (free) API key, set in Settings
const MAPTILER_ATTRIBUTION =
  '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const maptilerMaps = (key) => [
  { id: 'mt-streets', label: 'MapTiler streets', url: `https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=${key}`, attribution: MAPTILER_ATTRIBUTION, maxZoom: 22, maxNativeZoom: 20 },
  { id: 'mt-satellite', label: 'MapTiler satellite', url: `https://api.maptiler.com/maps/hybrid/256/{z}/{x}/{y}.jpg?key=${key}`, attribution: MAPTILER_ATTRIBUTION, maxZoom: 22, maxNativeZoom: 20 },
  { id: 'mt-outdoor', label: 'MapTiler outdoor', url: `https://api.maptiler.com/maps/outdoor-v2/256/{z}/{x}/{y}.png?key=${key}`, attribution: MAPTILER_ATTRIBUTION, maxZoom: 22, maxNativeZoom: 20 }
];
const allMaps = (key) => (key ? [...MAPS, ...maptilerMaps(key)] : MAPS);

// The key is shared by every map on the page: loaded once, updated when it is saved in Settings.
let mapKey = null; // null = not loaded yet
let loading = false;
const listeners = new Set();
export function setMapTilerKey(key) {
  mapKey = key || '';
  listeners.forEach((fn) => fn(mapKey));
}
function useMapTilerKey() {
  const [key, setKey] = useState(mapKey || '');
  useEffect(() => {
    listeners.add(setKey);
    if (mapKey === null && !loading) {
      // not signed in (the consignee's tracking page): there is no organization to ask
      if (!localStorage.getItem('fleetnova_token')) {
        setMapTilerKey('');
        return () => listeners.delete(setKey);
      }
      loading = true;
      organizationApi
        .get()
        .then((res) => setMapTilerKey(res.data?.settings?.mapTilerKey || ''))
        .catch(() => {
          mapKey = '';
        })
        .finally(() => {
          loading = false;
        });
    }
    return () => listeners.delete(setKey);
  }, []);
  return key;
}

const remembered = (maps) => {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return maps.some((m) => m.id === id) ? id : 'street';
  } catch {
    return 'street';
  }
};

// Re-measures the map after its container changed size (full screen on/off).
export function ResizeOn({ dep }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 80);
    return () => clearTimeout(t);
  }, [dep, map]);
  return null;
}

// Layer switcher with several base maps; replaces a single <TileLayer>.
export default function BaseLayers() {
  const { tr } = useT();
  const key = useMapTilerKey();
  const maps = allMaps(key);
  const selected = remembered(maps);
  return (
    <>
      <LayersControl key={key ? 'mt' : 'free'} position="topright">
        {maps.map((m) => (
          <LayersControl.BaseLayer key={m.id} name={tr(m.label)} checked={m.id === selected}>
            {m.overlayUrl ? (
              <LayerGroup>
                <TileLayer attribution={m.attribution} url={m.url} maxZoom={m.maxZoom} maxNativeZoom={m.maxZoom} />
                <TileLayer url={m.overlayUrl} maxZoom={m.maxZoom} maxNativeZoom={13} />
              </LayerGroup>
            ) : (
              <TileLayer attribution={m.attribution} url={m.url} maxZoom={m.maxZoom} maxNativeZoom={m.maxNativeZoom || m.maxZoom} />
            )}
          </LayersControl.BaseLayer>
        ))}
      </LayersControl>
      <RememberTr maps={maps} />
    </>
  );
}

// Matches the translated layer name back to its id.
function RememberTr({ maps }) {
  const { tr } = useT();
  useMapEvents({
    baselayerchange: (e) => {
      const m = maps.find((x) => tr(x.label) === e.name);
      if (!m) return;
      try {
        localStorage.setItem(STORAGE_KEY, m.id);
      } catch {
        // not remembered
      }
    }
  });
  return null;
}

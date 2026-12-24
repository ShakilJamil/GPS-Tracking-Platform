import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_STYLE_URL } from "./api";

export interface LiveVehicleItem {
  vehicleId: string;
  name: string;
  plateNo: string | null;
  lat: number;
  lng: number;
  speedKph: number;
  status: string;
  deviceTime: string;
  mapLinks: { geoUri: string; osmUrl: string };
}

const STATUS_COLOR: Record<string, string> = {
  moving: "#16A34A",
  idle: "#D97706",
  stopped: "#2563EB",
  offline: "#64748B",
};

/**
 * MapLibre GL + OpenFreeMap live fleet map with mandatory OSM attribution
 * and optional interactive polygon vertex drawing (`drawingPolygon = true`).
 */
export function LiveMapPanel({
  vehicles,
  attribution,
  drawingPolygon = false,
  draftVertices = [],
  onAddVertex,
}: {
  vehicles: LiveVehicleItem[];
  attribution: string;
  drawingPolygon?: boolean;
  draftVertices?: Array<[number, number]>;
  onAddVertex?: (coord: [number, number]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const drawingRef = useRef(drawingPolygon);
  const onAddVertexRef = useRef(onAddVertex);
  drawingRef.current = drawingPolygon;
  onAddVertexRef.current = onAddVertex;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE_URL,
      center: [90.4125, 23.8103],
      zoom: 11,
      attributionControl: false,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.on("click", (e) => {
      if (drawingRef.current && onAddVertexRef.current) {
        onAddVertexRef.current([Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))]);
      }
    });
    map.on("load", () => {
      map.addSource("draft-poly", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "draft-poly-fill",
        type: "fill",
        source: "draft-poly",
        paint: { "fill-color": "#0F766E", "fill-opacity": 0.2 },
      });
      map.addLayer({
        id: "draft-poly-line",
        type: "line",
        source: "draft-poly",
        paint: { "line-color": "#0F766E", "line-width": 2 },
      });
    });
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = drawingPolygon ? "crosshair" : "";
  }, [drawingPolygon]);

  useEffect(() => {
    const map = mapRef.current;
    const src = map?.getSource("draft-poly") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (draftVertices.length < 2) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    const closed =
      draftVertices.length >= 3 ? [...draftVertices, draftVertices[0]!] : draftVertices;
    src.setData({
      type: "Feature",
      properties: {},
      geometry:
        draftVertices.length >= 3
          ? { type: "Polygon", coordinates: [closed] }
          : { type: "LineString", coordinates: draftVertices },
    });
  }, [draftVertices]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const v of vehicles) {
      const el = document.createElement("div");
      el.className = "vehicle-dot";
      el.style.background = STATUS_COLOR[v.status] ?? "#64748B";
      el.title = `${v.name} (${v.speedKph.toFixed(0)} km/h)`;

      const popupHtml = `<strong>${v.name}</strong><br/>${v.speedKph.toFixed(0)} km/h · ${v.status}<br/>${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}<br/><a href="${v.mapLinks.osmUrl}" target="_blank" rel="noreferrer">Open in OSM</a>`;
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([v.lng, v.lat])
        .setPopup(new maplibregl.Popup({ offset: 12 }).setHTML(popupHtml))
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [vehicles]);

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="map-canvas" />
      <div className="map-attribution">{attribution}</div>
    </div>
  );
}

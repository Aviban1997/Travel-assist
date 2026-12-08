import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MutableRefObject } from "react";
import { api } from "./api";
import { ItineraryPlanner } from "./ItineraryPlanner";
import type { ExportMap } from "./tripExport";
import { itemTypes, type ItemType, type Trip, type TripInput, type TripItem, type TripItemInput } from "./types";


type MapPoint = [number, number];
type JourneyLeg = { id: string; from: string; to: string; flight: boolean; title: string; date: string; url?: string; phone?: string };
type MapInstance = { on(event: string, callback: (event: { sourceId?: string }) => void): void; remove(): void; addSource(id: string, source: unknown): void; addLayer(layer: unknown): void; fitBounds(bounds: [MapPoint, MapPoint], options: unknown): void; flyTo(options: unknown): void; addControl(control: unknown): void; getCanvas(): HTMLCanvasElement; isSourceLoaded(id: string): boolean; project(point: MapPoint): { x: number; y: number } };
type MapMarker = { setLngLat(point: MapPoint): MapMarker; addTo(map: MapInstance): MapMarker; remove(): void };
type MapLibrary = { Map: new (options: unknown) => MapInstance; Marker: new (options: unknown) => MapMarker; NavigationControl: new () => unknown };
let mapLibraryPromise: Promise<MapLibrary> | undefined;
function loadJourneyMap() {
  if (!mapLibraryPromise) mapLibraryPromise = new Promise<MapLibrary>((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";
    document.head.append(css);
    const script = document.createElement("script");
    script.src = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
    script.onload = () => resolve((window as unknown as { maplibregl: MapLibrary }).maplibregl);
    script.onerror = () => { mapLibraryPromise = undefined; css.remove(); script.remove(); reject(new Error("Map library unavailable")); };
    document.head.append(script);
  });
  return mapLibraryPromise;
}
const geocodeCache = new Map<string, MapPoint>();
async function journeyPoint(name: string, signal: AbortSignal): Promise<MapPoint> {
  const key = name.trim().toLowerCase();
  const cached = geocodeCache.get(key);
  if (cached) return cached;
  const response = await fetch("https://photon.komoot.io/api/?limit=1&q=" + encodeURIComponent(name), { signal });
  if (!response.ok) throw new Error("Location search unavailable");
  const data = await response.json() as { features?: { geometry: { coordinates: MapPoint } }[] };
  const point = data.features?.[0]?.geometry.coordinates;
  if (!point || !point.every(Number.isFinite)) throw new Error("Location not found: " + name);
  geocodeCache.set(key, point);
  return point;
}
function JourneyMap({ legs, selectedId, onSelect, captureRef }: { legs: JourneyLeg[]; selectedId: string | null; onSelect: (id: string) => void; captureRef: MutableRefObject<(() => ExportMap) | null> }) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapInstance | null>(null);
  const libRef = useRef<MapLibrary | null>(null);
  const locationMarker = useRef<MapMarker | null>(null);
  const watch = useRef<number | null>(null);
  const [status, setStatus] = useState("Loading journey map…");
  const [basemapStatus, setBasemapStatus] = useState("");
  const [locationStatus, setLocationStatus] = useState("");
  const [tracking, setTracking] = useState(false);
  const [selectedStop, setSelectedStop] = useState<string | null>(null);
  const [bounds, setBounds] = useState<[MapPoint, MapPoint] | null>(null);
  const key = JSON.stringify(legs);
  useEffect(() => {
    const controller = new AbortController();
    let map: MapInstance | undefined;
    let disposed = false;
    let basemapFailed = false;
    setStatus("Loading journey map…");
    setBasemapStatus("");
    setBounds(null);
    setSelectedStop(null);
    const current = JSON.parse(key) as JourneyLeg[];
    async function init() {
      try {
        const [lib, config] = await Promise.all([
          loadJourneyMap(),
          api.mapConfig(controller.signal).catch(() => null),
        ]);
        if (disposed || !host.current) return;
        libRef.current = lib;
        const tileUrl = config?.cartoTileUrl;
        if (!config) setBasemapStatus("The basemap settings couldn't be loaded.");
        else if (!tileUrl) setBasemapStatus("The basemap is not configured for this deployment.");
        map = new lib.Map({
          container: host.current, center: [89.4, 27.3], zoom: 5, preserveDrawingBuffer: true,
          style: {
            version: 8,
            sources: tileUrl ? { basemap: { type: "raster", tiles: [tileUrl], tileSize: 256, attribution: "© OpenStreetMap contributors © CARTO" } } : {},
            layers: tileUrl ? [{ id: "basemap", type: "raster", source: "basemap" }] : [],
          },
        });
        map.on("error", event => {
          if (!disposed && event.sourceId === "basemap") {
            basemapFailed = true;
            setBasemapStatus("Some basemap tiles couldn't be loaded.");
          }
        });
        mapRef.current = map;
        map.addControl(new lib.NavigationControl());
        await new Promise<void>(resolve => map!.on("load", () => resolve()));
        if (disposed) return;
        const stops: { name: string; point: MapPoint; leg: JourneyLeg }[] = [];
        const features: { type: "Feature"; properties: { dashed: boolean }; geometry: { type: "LineString"; coordinates: MapPoint[] } }[] = [];
        const missing: string[] = [];
        let approximate = 0;
        for (const leg of current) {
          try {
            const from = await journeyPoint(leg.from, controller.signal);
            const to = await journeyPoint(leg.to, controller.signal);
            if (disposed) return;
            for (const [name, point] of [[leg.from, from], [leg.to, to]] as [string, MapPoint][]) {
              if (stops[stops.length - 1]?.name.toLowerCase() !== name.toLowerCase()) stops.push({ name, point, leg });
            }
            let coordinates = [from, to];
            let dashed = leg.flight;
            if (!leg.flight) {
              try {
                const res = await fetch("https://routing.openstreetmap.de/routed-car/route/v1/driving/" + from.join(",") + ";" + to.join(",") + "?overview=full&geometries=geojson", { signal: controller.signal });
                const data = await res.json() as { routes?: { geometry: { coordinates: MapPoint[] } }[] };
                if (!res.ok || !data.routes?.[0]?.geometry.coordinates.length) throw new Error("No road route");
                coordinates = data.routes[0].geometry.coordinates;
              } catch { dashed = true; approximate++; }
            }
            features.push({ type: "Feature", properties: { dashed }, geometry: { type: "LineString", coordinates } });
          } catch { if (!disposed) missing.push(leg.title); }
        }
        if (disposed || !map) return;
        map.addSource("journey", { type: "geojson", data: { type: "FeatureCollection", features } });
        map.addLayer({ id: "roads", type: "line", source: "journey", filter: ["==", ["get", "dashed"], false], paint: { "line-color": "#ffffff", "line-width": 4 }, layout: { "line-join": "round", "line-cap": "round" } });
        map.addLayer({ id: "approximate", type: "line", source: "journey", filter: ["==", ["get", "dashed"], true], paint: { "line-color": "#ffffff", "line-width": 3, "line-dasharray": [2, 2] } });
        stops.forEach((stop, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "journey-marker";
          button.textContent = String(index + 1);
          button.title = stop.name;
          button.setAttribute("aria-label", "Stop " + (index + 1) + ": " + stop.name);
          button.onclick = () => { setSelectedStop(stop.name); onSelect(stop.leg.id); };
          new lib.Marker({ element: button }).setLngLat(stop.point).addTo(map!);
        });
        if (stops.length) {
          const points = stops.map(s => s.point);
          const extent: [MapPoint, MapPoint] = [[Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1]))], [Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))]];
          setBounds(extent);
          map.fitBounds(extent, { padding: 55, maxZoom: 13, duration: 0 });
        }
        const renderedMap = map;
        captureRef.current = () => {
          const result: ExportMap = {
            paths: features.map(feature => ({ coordinates: feature.geometry.coordinates, dashed: feature.properties.dashed })),
            stops: stops.map(({ name, point }) => ({ name, point })),
          };
          if (!tileUrl || basemapFailed || !stops.length || disposed) return result;
          try {
            if (!renderedMap.isSourceLoaded("basemap")) return result;
            const source = renderedMap.getCanvas();
            const cssWidth = source.clientWidth, cssHeight = source.clientHeight;
            if (!cssWidth || !cssHeight) return result;
            const markers = stops.map(stop => renderedMap.project(stop.point));
            // A zoomed-in view should not silently crop stops from the exported map.
            if (markers.some(p => p.x < 12 || p.x > cssWidth - 12 || p.y < 12 || p.y > cssHeight - 12)) return result;
            const scale = Math.min(2, 1400 / Math.max(cssWidth, cssHeight));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(cssWidth * scale));
            canvas.height = Math.max(1, Math.round(cssHeight * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) return result;
            ctx.scale(canvas.width / cssWidth, canvas.height / cssHeight);
            ctx.fillStyle = "#182529";
            ctx.fillRect(0, 0, cssWidth, cssHeight);
            ctx.drawImage(source, 0, 0, cssWidth, cssHeight);
            // MapLibre markers are DOM elements, so draw the numbered stops ourselves.
            // Do not copy the live-location marker into a shareable document.
            markers.forEach(({ x, y }, index) => {
              ctx.beginPath();
              ctx.arc(x, y, 10, 0, Math.PI * 2);
              ctx.fillStyle = "#182529";
              ctx.fill();
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = 2;
              ctx.stroke();
              ctx.font = "bold 10px sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = "#ffffff";
              ctx.fillText(String(index + 1), x, y);
            });
            result.image = { jpeg: canvas.toDataURL("image/jpeg", 0.86), width: canvas.width, height: canvas.height };
          } catch { /* Canvas export is optional; the PDF still includes the route diagram. */ }
          return result;
        };
        setStatus([missing.length ? "Unresolved routes: " + missing.join(", ") : "", approximate ? approximate + " road route(s) unavailable; dashed lines are approximate." : "", !stops.length ? "No mapped stops. Check your route locations." : ""].filter(Boolean).join(" "));
      } catch { if (!disposed) setStatus("Map unavailable. Use the saved route directions below."); }
    }
    void init();
    return () => { disposed = true; controller.abort(); captureRef.current = null; if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; locationMarker.current = null; map?.remove(); mapRef.current = null; };
  }, [key, onSelect, captureRef]);
  function toggleLocation() {
    if (watch.current !== null) { navigator.geolocation.clearWatch(watch.current); watch.current = null; locationMarker.current?.remove(); locationMarker.current = null; setTracking(false); setLocationStatus(""); return; }
    if (!navigator.geolocation || !mapRef.current || !libRef.current) { setLocationStatus("Location is unavailable."); return; }
    setTracking(true);
    setLocationStatus("Waiting for location permission…");
    watch.current = navigator.geolocation.watchPosition(position => {
      const point: MapPoint = [position.coords.longitude, position.coords.latitude];
      if (!mapRef.current || !libRef.current) return;
      if (!locationMarker.current) {
        const dot = document.createElement("div"); dot.className = "journey-location"; dot.title = "Your location";
        locationMarker.current = new libRef.current.Marker({ element: dot }).setLngLat(point).addTo(mapRef.current);
        mapRef.current.flyTo({ center: point, zoom: 12 });
      } else locationMarker.current.setLngLat(point);
      setLocationStatus("Live location enabled");
    }, () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setTracking(false); setLocationStatus("Unable to access your location."); }, { enableHighAccuracy: true });
  }
  const selected = legs.find(leg => leg.id === selectedId);
  return <div className="journey-map"><div ref={host} className="journey-map-canvas" /><div className="journey-controls"><button type="button" className="button button-quiet" disabled={!bounds} onClick={() => bounds && mapRef.current?.fitBounds(bounds, { padding: 55, maxZoom: 13 })}>Fit journey</button><button type="button" className="button button-quiet" onClick={toggleLocation}>{tracking ? "Stop location" : "My location"}</button></div><p className="journey-message" role="status">{status || "Solid: road route · Dashed: flight or approximate route"} {basemapStatus} {locationStatus}</p>{selected && <div className="journey-detail"><strong>{selectedStop || selected.title}</strong><p>{selected.from} → {selected.to} {selected.date}</p>{selected.url && <a className="item-link" href={selected.url} target="_blank" rel="noopener noreferrer">Open saved link ↗</a>}{selected.phone && <a className="item-link" href={telephoneHref(selected.phone) ?? undefined}>Call contact</a>}</div>}</div>;
}

type View = "overview" | "itinerary" | "map" | "research";
type Field = { key: string; label: string; type?: string; placeholder?: string };

const labels: Record<ItemType, string> = {
  flight: "Flight",
  stay: "Stay",
  transport: "Taxi & transport",
  place: "Place to visit",
  guide: "Guide",
  visa: "Visa",
  fee: "Fee",
  research: "Research",
  note: "Note",
};

const icons: Record<ItemType, string> = {
  flight: "✈",
  stay: "⌂",
  transport: "↗",
  place: "◎",
  guide: "♧",
  visa: "▣",
  fee: "₹",
  research: "⌕",
  note: "▤",
};

const tabs: { id: "all" | ItemType; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "flight", label: "Flights" },
  { id: "stay", label: "Stays" },
  { id: "transport", label: "Transport" },
  { id: "place", label: "Places" },
  { id: "guide", label: "Guides" },
  { id: "visa", label: "Visas" },
  { id: "fee", label: "Fees" },
  { id: "research", label: "Research" },
  { id: "note", label: "Notes" },
];

const itemFields: Record<ItemType, Field[]> = {
  flight: [
    { key: "airline", label: "Airline", placeholder: "e.g. British Airways" },
    { key: "from", label: "From", placeholder: "e.g. SFO" },
    { key: "to", label: "To", placeholder: "e.g. LIS" },
    { key: "departDate", label: "Departure date", type: "date" },
    { key: "departTime", label: "Departure time", type: "time" },
    { key: "arriveDate", label: "Arrival date", type: "date" },
    { key: "arriveTime", label: "Arrival time", type: "time" },
    { key: "confirmation", label: "Confirmation code", placeholder: "e.g. ABC123" },
    { key: "url", label: "Website or booking link (optional)", type: "url", placeholder: "https://" },
  ],
  stay: [
    { key: "property", label: "Property / hotel", placeholder: "e.g. Casa do Mercado" },
    { key: "location", label: "Address or neighborhood", placeholder: "e.g. Baixa, Lisbon" },
    { key: "checkIn", label: "Check-in", type: "date" },
    { key: "checkOut", label: "Check-out", type: "date" },
    { key: "confirmation", label: "Confirmation code" },
    { key: "url", label: "Website or booking link (optional)", type: "url", placeholder: "https://" },
  ],
  transport: [
    { key: "provider", label: "Provider", placeholder: "e.g. taxi, Uber, train" },
    { key: "driverName", label: "Driver name (optional)", placeholder: "e.g. Tashi" },
    { key: "driverPhone", label: "Driver phone (optional)", type: "tel", placeholder: "+975 17 123 456" },
    { key: "pickup", label: "Pickup", placeholder: "e.g. Lisbon Airport" },
    { key: "dropoff", label: "Drop-off", placeholder: "e.g. Hotel" },
    { key: "pickupDate", label: "Date", type: "date" },
    { key: "pickupTime", label: "Time", type: "time" },
    { key: "confirmation", label: "Booking reference" },
    { key: "url", label: "Website or booking link (optional)", type: "url", placeholder: "https://" },
  ],
  place: [
    { key: "location", label: "Neighborhood / address", placeholder: "e.g. Belém" },
    { key: "date", label: "Date to visit", type: "date" },
    { key: "time", label: "Time / opening hours", placeholder: "e.g. 10:00 AM" },
    { key: "url", label: "Website or map link", type: "url", placeholder: "https://" },
    { key: "imageUrl", label: "Photo URL", type: "url", placeholder: "Paste a direct image URL" },
  ],
  guide: [
    { key: "location", label: "Meeting place", placeholder: "e.g. Thimphu city center" },
    { key: "date", label: "Date", type: "date" },
    { key: "time", label: "Meeting time", type: "time" },
    { key: "language", label: "Language", placeholder: "e.g. English, Dzongkha" },
    { key: "phone", label: "Guide phone (optional)", type: "tel", placeholder: "+975 17 123 456" },
    { key: "url", label: "Website or booking link", type: "url", placeholder: "https://" },
    { key: "confirmation", label: "Booking reference" },
    { key: "notes", label: "Notes", placeholder: "Anything to remember" },
  ],
  visa: [
    { key: "country", label: "Country or region", placeholder: "e.g. Japan" },
    { key: "visaType", label: "Visa type", placeholder: "e.g. Tourist visa" },
    { key: "date", label: "Application or appointment date", type: "date" },
    { key: "status", label: "Status", placeholder: "e.g. To apply, submitted, approved" },
    { key: "confirmation", label: "Application reference" },
    { key: "url", label: "Application website", type: "url", placeholder: "https://" },
    { key: "notes", label: "Notes", placeholder: "Documents to prepare or other reminders" },
  ],
  fee: [
    { key: "feeType", label: "Fee type", placeholder: "e.g. Tourist tax, baggage fee" },
    { key: "paidTo", label: "Paid to", placeholder: "e.g. City office, airline" },
    { key: "date", label: "Due or payment date", type: "date" },
    { key: "confirmation", label: "Payment reference" },
    { key: "url", label: "Payment or receipt link", type: "url", placeholder: "https://" },
    { key: "notes", label: "Notes", placeholder: "Anything to remember" },
  ],
  research: [
    { key: "url", label: "Website link", type: "url", placeholder: "https://" },
    { key: "notes", label: "What do you want to remember?", placeholder: "Add a note about this link" },
  ],
  note: [
    { key: "date", label: "Date (optional)", type: "date" },
    { key: "notes", label: "Your note", placeholder: "Anything you want to remember" },
    { key: "url", label: "Website or booking link (optional)", type: "url", placeholder: "https://" },
  ],
};

function formatDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatShortDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function dateRange(start?: string | null, end?: string | null) {
  if (start && end) return `${formatShortDate(start)} – ${formatShortDate(end)}`;
  return formatShortDate(start || end) || "Dates not set";
}

function currencyFractionDigits(currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function money(minorUnits: number | null | undefined, currency: string) {
  if (minorUnits == null) return "—";
  const fractionDigits = currencyFractionDigits(currency);
  const amount = minorUnits / (10 ** fractionDigits);
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(fractionDigits)}`;
  }
}

function safeExternalUrl(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function telephoneHref(value?: string) {
  const phone = value?.trim().replace(/[^\d+]/g, "") ?? "";
  return /^\+?\d{5,15}$/.test(phone) ? `tel:${phone}` : null;
}

function whatsAppHref(value?: string) {
  const phone = value?.trim().replace(/\D/g, "") ?? "";
  return telephoneHref(value) ? `https://wa.me/${phone}` : null;
}

function detailDate(item: TripItem) {
  const details = item.details ?? {};
  if (item.type === "flight") return details.departDate || details.arriveDate || "";
  if (item.type === "stay") return details.checkIn || "";
  if (item.type === "transport") return details.pickupDate || "";
  return details.date || "";
}

function detailTime(item: TripItem) {
  const details = item.details ?? {};
  if (item.type === "flight") return details.departDate ? details.departTime || "" : details.arriveTime || "";
  if (item.type === "transport") return details.pickupTime || "";
  if (item.type === "stay") return details.checkInTime || "";
  return details.time || "";
}

function itemRoute(item: TripItem) {
  const details = item.details ?? {};
  const from = item.type === "flight" ? details.from : item.type === "transport" ? details.pickup : "";
  const to = item.type === "flight" ? details.to : item.type === "transport" ? details.dropoff : "";
  return from?.trim() && to?.trim() ? { from: from.trim(), to: to.trim() } : null;
}

function scheduleKey(item: TripItem) {
  const date = detailDate(item);
  return date ? `${date}T${detailTime(item) || "23:59"}` : "9999-12-31T23:59";
}

function sortItems(items: TripItem[]) {
  return [...items].sort((a, b) => scheduleKey(a).localeCompare(scheduleKey(b)));
}

function scheduleLabel(item: TripItem) {
  const date = detailDate(item);
  if (!date) return "";
  const time = detailTime(item);
  return `${formatDate(date)}${time ? ` · ${time}` : ""}`;
}

function detailSummary(item: TripItem) {
  const details = item.details ?? {};
  if (item.type === "flight") {
    const route = [details.from, details.to].filter(Boolean).join(" → ");
    return [route, details.arriveDate && `Arrives ${formatDate(details.arriveDate)}${details.arriveTime ? ` ${details.arriveTime}` : ""}`, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  if (item.type === "stay") {
    return [details.property, details.location, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  if (item.type === "transport") {
    const route = details.pickup && details.dropoff
      ? `${details.pickup} → ${details.dropoff}`
      : details.pickup || details.dropoff;
    return [details.provider, route, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  if (item.type === "place") return [details.location, details.notes].filter(Boolean).join(" · ");
  if (item.type === "guide") {
    return [details.location, details.language, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  if (item.type === "visa") {
    return [details.country, details.visaType, details.status, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  if (item.type === "fee") {
    return [details.feeType, details.paidTo, details.confirmation && `Ref ${details.confirmation}`].filter(Boolean).join(" · ");
  }
  return details.notes || "";
}

function App() {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [view, setView] = useState<View>("overview");
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"all" | ItemType>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [exporting, setExporting] = useState(false);
  const captureMapRef = useRef<(() => ExportMap) | null>(null);
  const [tripModal, setTripModal] = useState(false);
  const [editingTrip, setEditingTrip] = useState<Trip | null>(null);
  const [itemModal, setItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<TripItem | null>(null);
  const [itemType, setItemType] = useState<ItemType>("flight");
  const [itemTitle, setItemTitle] = useState("");
  const [placeImageUrl, setPlaceImageUrl] = useState("");
  const [placeImagePreviewFailed, setPlaceImagePreviewFailed] = useState(false);
  const [researchQuery, setResearchQuery] = useState("");
  const [formError, setFormError] = useState("");
  useEffect(() => { setFormError(""); }, [tripModal, itemModal]);

  useEffect(() => {
    if (!tripModal && !itemModal) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>(".modal-card");
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]") ?? []).filter(el => el.getClientRects().length > 0);
    focusable()[0]?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setTripModal(false); setItemModal(false); }
      if (event.key === "Tab") { const elements = focusable(); const first = elements[0]; const last = elements[elements.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, [tripModal, itemModal]);

  const activeTrip = trips.find((trip) => trip.id === activeTripId) ?? null;

  const refreshTrips = useCallback(async (preferredId?: string) => {
    setLoading(true);
    try {
      const result = await api.trips();
      setTrips(result);
      setActiveTripId((current) => {
        if (preferredId && result.some((trip) => trip.id === preferredId)) return preferredId;
        if (current && result.some((trip) => trip.id === current)) return current;
        return result[0]?.id ?? null;
      });
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load trips.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshTrips();
  }, [refreshTrips]);

  const items = useMemo(() => {
    if (!activeTrip) return [];
    const filtered = activeTrip.items.filter((item) => {
      const matchesTab = view === "research"
        ? item.type === "research"
        : activeTab === "all" || item.type === activeTab;
      const searchable = `${item.title} ${item.type} ${JSON.stringify(item.details ?? {})}`.toLowerCase();
      return matchesTab && searchable.includes(query.toLowerCase());
    });
    return sortItems(filtered);
  }, [activeTrip, activeTab, query, view]);

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function openNewTrip() {
    setEditingTrip(null);
    setTripModal(true);
  }

  function openNewItem(type?: ItemType) {
    setEditingItem(null);
    const newType = type ?? (view === "research" ? "research" : activeTab === "all" ? "flight" : activeTab);
    setItemType(newType);
    setItemTitle("");
    setPlaceImageUrl("");
    setPlaceImagePreviewFailed(false);
    setItemModal(true);
  }

  function editItem(item: TripItem) {
    setEditingItem(item);
    setItemType(item.type);
    setItemTitle(item.title);
    setPlaceImageUrl(item.details?.imageUrl ?? "");
    setPlaceImagePreviewFailed(false);
    setItemModal(true);
  }

  async function submitTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!String(form.get("name") || "").trim() || !String(form.get("destination") || "").trim()) { setFormError("Enter a trip name and destination."); return; }
    const startDate = String(form.get("startDate") || "") || null;
    const endDate = String(form.get("endDate") || "") || null;
    if (startDate && endDate && endDate < startDate) {
      setError("The trip end date must be on or after the start date.");
      return;
    }
    const input: TripInput = {
      name: String(form.get("name") || "").trim(),
      destination: String(form.get("destination") || "").trim(),
      startDate,
      endDate,
      travelers: Number(form.get("travelers")) || 1,
      currency: String(form.get("currency") || "USD"),
    };
    try {
      const trip = editingTrip
        ? await api.updateTrip(editingTrip.id, input)
        : await api.createTrip(input);
      await refreshTrips(trip.id);
      setTripModal(false);
      setEditingTrip(null);
      setView("overview");
      notify(editingTrip ? "Trip details updated." : "Your trip is ready.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this trip.");
    }
  }

  async function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeTrip) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    if (!title) { setFormError("Enter a name for this detail."); return; }
    const priceValue = String(form.get("price") || "").trim();
    const price = priceValue ? Number(priceValue) : null;
    const fractionDigits = currencyFractionDigits(activeTrip.currency);
    if (price !== null && (!Number.isFinite(price) || price < 0 || (fractionDigits === 0 && !Number.isInteger(price)))) {
      setError("Enter a valid non-negative price.");
      return;
    }
    const details = Object.fromEntries(
      itemFields[itemType]
        .map((field) => [field.key, String(form.get(field.key) || "").trim()])
        .filter(([, value]) => value),
    ) as Record<string, string>;
    for (const key of ["url", "imageUrl"]) {
      if (!details[key]) continue;
      const url = safeExternalUrl(details[key]);
      if (!url) {
        setError("Links and photos must use a complete http:// or https:// URL.");
        return;
      }
      details[key] = url;
    }
    if ((details.driverPhone && !telephoneHref(details.driverPhone)) || (details.phone && !telephoneHref(details.phone))) {
      setError("Enter a valid phone number, including the country code when possible.");
      return;
    }
    const input: TripItemInput = {
      title,
      type: itemType,
      priceMinorUnits: price === null ? null : Math.round(price * (10 ** fractionDigits)),
      details,
    };
    try {
      if (editingItem) await api.updateItem(activeTrip.id, editingItem.id, input);
      else await api.createItem(activeTrip.id, input);
      await refreshTrips(activeTrip.id);
      setItemModal(false);
      setEditingItem(null);
      notify(editingItem ? "Trip detail updated." : `${labels[itemType]} saved to your trip.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this detail.");
    }
  }

  async function deleteItem(item: TripItem) {
    if (!activeTrip || !window.confirm(`Remove "${item.title}" from this trip?`)) return;
    try {
      await api.deleteItem(activeTrip.id, item.id);
      await refreshTrips(activeTrip.id);
      notify("Removed from your trip.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove this detail.");
    }
  }

  async function deleteTrip() {
    if (!activeTrip || !window.confirm(`Delete "${activeTrip.name}" and all its details?`)) return;
    try {
      await api.deleteTrip(activeTrip.id);
      await refreshTrips();
      setTripModal(false);
      setEditingTrip(null);
      notify("Trip deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete this trip.");
    }
  }

  function searchWeb(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = researchQuery.trim();
    if (!term) return;
    const search = `${term} ${activeTrip?.destination ?? ""}`.trim();
    window.open(`https://www.google.com/search?q=${encodeURIComponent(search)}`, "_blank", "noopener,noreferrer");
    setView("research");
    setActiveTab("research");
    notify("Search opened in a new tab. Save anything useful to your trip.");
  }

  function promptSearch() {
    setView("research");
    setActiveTab("research");
    setQuery("");
    window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".research-toolbar input")?.focus());
  }

  function renderItemFormFields() {
    return itemFields[itemType].map((field) => {
      if (field.key === "imageUrl") {
        const previewUrl = safeExternalUrl(placeImageUrl);
        return (
          <div key={field.key}>
            <label className="field-label">{field.label}
              <input
                name={field.key}
                type="url"
                value={placeImageUrl}
                onChange={(event) => { setPlaceImageUrl(event.target.value); setPlaceImagePreviewFailed(false); }}
                placeholder={field.placeholder}
              />
            </label>
            {previewUrl && !placeImagePreviewFailed && (
              <img className="place-image-preview" src={previewUrl} alt="Preview of the selected place photo" onError={() => setPlaceImagePreviewFailed(true)} />
            )}
          </div>
        );
      }
      return (
        <label className="field-label" key={field.key}>
          {field.label}
          {field.key === "notes" ? (
            <textarea name={field.key} defaultValue={editingItem?.details?.[field.key] ?? ""} placeholder={field.placeholder} />
          ) : (
            <input
              name={field.key}
              type={field.type ?? "text"}
              defaultValue={editingItem?.details?.[field.key] ?? ""}
              placeholder={field.placeholder}
            />
          )}
        </label>
      );
    });
  }

  const tripTotal = activeTrip?.items.reduce((sum, item) => sum + (item.priceMinorUnits ?? 0), 0) ?? 0;
  const count = (type: ItemType) => activeTrip?.items.filter((item) => item.type === type).length ?? 0;
  const routeItems = activeTrip?.items
    .filter((item) => itemRoute(item) !== null)
    .sort((a, b) => scheduleKey(a).localeCompare(scheduleKey(b))) ?? [];
  const selectedRoute = routeItems.find((item) => item.id === selectedRouteId) ?? routeItems[0] ?? null;
  const selectedRouteDetails = selectedRoute ? itemRoute(selectedRoute) : null;
  const mapDirectionsUrl = selectedRouteDetails
    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(selectedRouteDetails.from)}&destination=${encodeURIComponent(selectedRouteDetails.to)}`
    : "";
  async function exportTrip() {
    if (!activeTrip || exporting) return;
    setExporting(true);
    try {
      const map = captureMapRef.current?.();
      const { downloadTripPdf } = await import("./tripExport");
      downloadTripPdf({
        name: activeTrip.name,
        destination: activeTrip.destination,
        dates: dateRange(activeTrip.startDate, activeTrip.endDate),
        map,
        legs: routeItems.flatMap(item => {
          const route = itemRoute(item);
          return route ? [{ ...route, flight: item.type === "flight" }] : [];
        }),
        rows: sortItems(activeTrip.items).map(item => ({
          day: formatDate(detailDate(item)) || "Unscheduled",
          time: detailTime(item),
          title: item.title,
          type: labels[item.type],
          detail: [detailSummary(item), item.priceMinorUnits != null ? money(item.priceMinorUnits, activeTrip.currency) : ""].filter(Boolean).join(" · "),
          notes: item.type === "place" ? undefined : item.details?.notes,
          url: safeExternalUrl(item.details?.url) ?? undefined,
          phone: item.details?.driverPhone || item.details?.phone,
        })),
      });
    } catch {
      setToast("Couldn't create the itinerary PDF. Please try again.");
      window.setTimeout(() => setToast(""), 2600);
    } finally {
      setExporting(false);
    }
  }
  const quickCalls = activeTrip?.items.flatMap((item) => {
    const phone = item.type === "transport" ? item.details?.driverPhone : item.type === "guide" ? item.details?.phone : undefined;
    const href = telephoneHref(phone);
    if (!phone || !href) return [];
    return [{
      id: item.id,
      href,
      phone,
      name: item.type === "transport" ? item.details?.driverName || item.title : item.title,
      contactType: item.type === "transport" ? "Taxi driver" : "Guide",
      icon: icons[item.type],
      type: item.type,
    }];
  }) ?? [];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href="#" aria-label="Wayfare home">
          <span className="brand-mark" aria-hidden="true">w.</span><span>wayfare</span>
        </a>
        <label className="mobile-trip-picker">
          <span className="sr-only">Choose a trip</span>
          <select
            aria-label="Choose a trip"
            value={activeTripId ?? ""}
            disabled={!trips.length}
            onChange={(event) => {
              setActiveTripId(event.target.value || null);
              setView("overview");
              setActiveTab("all");
              setQuery("");
            }}
          >
            {!trips.length && <option value="">No trips</option>}
            {trips.map((trip) => <option value={trip.id} key={trip.id}>{trip.name}</option>)}
          </select>
        </label>
        <div className="sidebar-label">YOUR SPACE</div>
        {([
          ["overview", "◫", "Trip overview"],
          ["itinerary", "▤", "Itinerary"],
          ["map", "⌖", "Trip map"],
          ["research", "⌕", "Research & links"],
        ] as [View, string, string][]).map(([id, icon, label]) => (
          <button className={`nav-link ${view === id ? "is-active" : ""}`} key={id} aria-label={label} aria-current={view === id ? "page" : undefined} onClick={() => { setView(id); setActiveTab(id === "research" ? "research" : "all"); setQuery(""); }}>
            <span className="nav-icon" aria-hidden="true">{icon}</span>{label}
          </button>
        ))}
        <div className="sidebar-divider" />
        <div className="trip-list-heading">
          <span className="sidebar-label">YOUR TRIPS</span>
          <button className="icon-button sidebar-add" onClick={openNewTrip} aria-label="Add a trip" title="Add a trip">+</button>
        </div>
        <div className="trip-list">
          {trips.map((trip) => (
            <button key={trip.id} className={`trip-nav-item ${trip.id === activeTripId ? "is-active" : ""}`} onClick={() => { setActiveTripId(trip.id); setView("overview"); setActiveTab("all"); setQuery(""); }}>
              <span className="trip-nav-dot" /><span className="trip-nav-name">{trip.name}</span>
            </button>
          ))}
          {!trips.length && <div className="trip-list-empty">Your trips will show up here once you create one.</div>}
        </div>
        <div className="sidebar-spacer" />
        <button className="nav-link" onClick={openNewTrip}>＋ New trip</button>
        <div className="sidebar-footer"><div className="footer-avatar" aria-hidden="true">✦</div><div><strong>Your travel space</strong><span>Saved to your database</span></div></div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>My trips</span><span className="crumb-slash">/</span><strong>{view === "overview" ? "Overview" : view === "itinerary" ? "Itinerary" : view === "map" ? "Trip map" : "Research & links"}</strong></div>
          <div className="topbar-actions">
            {activeTrip && <button className="button button-quiet" onClick={promptSearch}><span aria-hidden="true">↗</span> Search the web</button>}
            <button className="button button-primary" disabled={!activeTrip} onClick={() => openNewItem()}><span aria-hidden="true">＋</span> Add to trip</button>
          </div>
        </header>

        <section className="page" aria-live="polite">
          {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}
          {loading && <div className="loading-state">Loading your trips…</div>}
          {!loading && !activeTrip && !error && (
            <div className="empty-state"><div className="empty-state-card">
              <div className="empty-illustration" aria-hidden="true">✈</div><span className="eyebrow">LESS TABS, MORE TAKEOFF</span>
              <h1>Your next trip starts here.</h1><p>One calm little space for your flights, stays, plans, places to explore, and all those links you keep meaning to save.</p>
              <div className="empty-buttons"><button className="button button-primary" onClick={openNewTrip}>Plan your first trip <span aria-hidden="true">→</span></button></div>
              <div className="empty-note">Your plans are stored in your trip database.</div>
            </div></div>
          )}

          {!loading && activeTrip && view === "overview" && (
            <>
              <div className="page-heading">
                <div><span className="eyebrow">YOUR TRIP, ALL IN ONE PLACE</span><h1>{activeTrip.name}</h1><p>{activeTrip.destination} · {activeTrip.travelers} travelers</p><button className="text-button" onClick={() => { setEditingTrip(activeTrip); setTripModal(true); }}>Edit trip details</button></div>
                <div className="trip-dates"><span className="date-icon" aria-hidden="true">▦</span>{dateRange(activeTrip.startDate, activeTrip.endDate)}</div>
              </div>
              <section className="hero-card">
                <div className="hero-copy"><span className="hero-kicker">A LITTLE LESS PLANNING, A LOT MORE WANDERING</span><h2>Explore {activeTrip.destination}.</h2><p>Flights, stays, little discoveries — keep every detail together, and enjoy the fun of planning.</p></div>
                <div className="hero-art" style={{ backgroundImage: "linear-gradient(135deg, #244b40, #72917b)" }}><span className="hero-art-badge">✦ &nbsp; {activeTrip.destination}</span></div>
              </section>
              <div className="summary-grid">
                <div className="summary-card"><span className="summary-icon">✈</span><div><div className="summary-number">{count("flight")}</div><div className="summary-label">Flights</div></div></div>
                <div className="summary-card"><span className="summary-icon">⌂</span><div><div className="summary-number">{count("stay")}</div><div className="summary-label">Stays</div></div></div>
                <div className="summary-card"><span className="summary-icon">◎</span><div><div className="summary-number">{count("place")}</div><div className="summary-label">Places to visit</div></div></div>
                <div className="summary-card"><span className="summary-icon">＄</span><div><div className="summary-number">{money(tripTotal, activeTrip.currency)}</div><div className="summary-label">Planned total · {activeTrip.currency}</div></div></div>
              </div>
              {quickCalls.length > 0 && <section className="panel quick-calls">
                <div className="panel-heading"><h3>Quick calls</h3><span className="panel-caption">YOUR TAXI & GUIDE CONTACTS</span></div>
                <div className="quick-call-list">{quickCalls.map((contact) => (
                  <div className="quick-call-card" key={contact.id}>
                    <span className={`item-type-icon ${contact.type}`} aria-hidden="true">{contact.icon}</span>
                    <div className="quick-call-info"><strong>{contact.name}</strong><span>{contact.contactType} · {contact.phone}</span></div>
                    <div className="quick-call-actions">
                      <a className="button button-quiet call-button" href={contact.href} aria-label={`Call ${contact.contactType.toLowerCase()} ${contact.name}`}>☎ <span>Call</span></a>
                      <a className="button button-quiet call-button whatsapp-button" href={whatsAppHref(contact.phone) ?? undefined} target="_blank" rel="noopener noreferrer" aria-label={`Open WhatsApp chat to call ${contact.name}`} title="Open WhatsApp chat to start a voice call">WhatsApp</a>
                    </div>
                  </div>
                ))}</div>
              </section>}
              <div className="section-heading"><h2>Make this trip yours</h2><button className="text-button" onClick={() => openNewItem()}>＋ Add a detail</button></div>
              <div className="overview-columns">
                <section className="panel"><div className="panel-heading"><h3>Coming together</h3><span className="panel-caption">{activeTrip.items.length} saved details</span></div>
                  {activeTrip.items.length ? <div className="timeline">{sortItems(activeTrip.items).slice(0, 4).map((item) => (
                    <div className="timeline-row" key={item.id}><div className="timeline-time"><span>{formatDate(detailDate(item)) || labels[item.type]}</span>{detailTime(item) && <time dateTime={`${detailDate(item)}T${detailTime(item)}`}>{detailTime(item)}</time>}</div><div className="timeline-track"><span className="timeline-dot" /></div><div className="timeline-content"><div className="timeline-title">{item.title}</div>{safeExternalUrl(item.details?.url) && <a className="item-link" href={safeExternalUrl(item.details?.url) ?? undefined} target="_blank" rel="noopener noreferrer">Open saved link ↗</a>}<div className="timeline-subtitle">{detailSummary(item) || labels[item.type]}{item.priceMinorUnits != null ? ` · ${money(item.priceMinorUnits, activeTrip.currency)}` : ""}</div></div></div>
                  ))}</div> : <div className="timeline-empty">Your plans will come together here. Start with a flight, a place you want to see, or anything you don't want to forget.<br /><button className="text-button" onClick={() => openNewItem()}>＋ Add your first detail</button></div>}
                  <button className="text-button" onClick={() => setView("itinerary")}>View all trip details →</button>
                </section>
                <section className="panel"><div className="panel-heading"><h3>Find your next favorite</h3><span className="panel-caption">THE WEB, AT YOUR FINGERTIPS</span></div>
                  <div className="research-prompt"><span className="prompt-icon" aria-hidden="true">⌕</span><h4>Curious about {activeTrip.destination}?</h4><p>Search travel guides, local favorites, and hidden gems. Save the good finds here.</p>
                    <form className="research-input" onSubmit={searchWeb}><input aria-label="Search the web" value={researchQuery} onChange={(event) => setResearchQuery(event.target.value)} placeholder={`e.g. best coffee in ${activeTrip.destination.split(",")[0]}`} required /><button type="submit">Search ↗</button></form>
                  </div>
                  {activeTrip.items.filter((item) => item.type === "research").slice(0, 3).map((item) => {
                    const url = safeExternalUrl(item.details?.url);
                    return url && <a className="saved-link" href={url} target="_blank" rel="noopener noreferrer" key={item.id}><span>↗</span><span>{item.title}</span></a>;
                  })}
                  <button className="text-button" onClick={() => { setView("research"); setActiveTab("research"); }}>See your saved research →</button>
                </section>
              </div>
            </>
          )}

          {!loading && activeTrip && view === "map" && (
            <>
              <div className="page-heading">
                <div><span className="eyebrow">YOUR TRIP, ON THE MAP</span><h1>Trip map</h1><p>{activeTrip.name} · {activeTrip.destination}</p></div>
                <div className="map-heading-actions">
                  <div className="trip-dates"><span className="date-icon" aria-hidden="true">▦</span>{dateRange(activeTrip.startDate, activeTrip.endDate)}</div>
                  <button type="button" className="button button-primary" onClick={() => void exportTrip()} disabled={exporting}>
                    {exporting ? "Preparing PDF…" : "Download itinerary & map"}
                  </button>
                </div>
              </div>
              <div className="map-layout">
                <section className="map-panel panel" aria-label="Selected route map">
                  {selectedRoute && selectedRouteDetails ? (
                    <>
                      <JourneyMap legs={routeItems.flatMap(item => { const route = itemRoute(item); return route ? [{ ...route, id: item.id, title: item.title, flight: item.type === "flight", date: detailDate(item), url: safeExternalUrl(item.details?.url) ?? undefined, phone: item.details?.driverPhone }] : []; })} selectedId={selectedRoute.id} onSelect={setSelectedRouteId} captureRef={captureMapRef} />
                      <a className="map-open-link" href={mapDirectionsUrl} target="_blank" rel="noopener noreferrer">Open directions in Google Maps ↗</a>
                    </>
                  ) : (
                    <div className="map-empty">
                      <span className="map-empty-icon" aria-hidden="true">⌖</span>
                      <h2>No routes to show yet</h2>
                      <p>Add a flight with a From and To, or a transfer with Pickup and Drop-off, to see it here.</p>
                      <button className="button button-primary" onClick={() => openNewItem("flight")}>＋ Add a route</button>
                    </div>
                  )}
                </section>
                <section className="map-routes panel" aria-label="Trip routes">
                  <div className="panel-heading"><h2>Routes</h2><span className="panel-caption">{routeItems.length} saved</span></div>
                  {routeItems.length ? (
                    <div className="map-route-list">
                      {routeItems.map((item) => {
                        const route = itemRoute(item);
                        if (!route) return null;
                        const date = detailDate(item);
                        const time = detailTime(item);
                        return (
                          <button
                            className={`map-route ${selectedRoute?.id === item.id ? "is-selected" : ""}`}
                            type="button"
                            key={item.id}
                            aria-pressed={selectedRoute?.id === item.id}
                            onClick={() => setSelectedRouteId(item.id)}
                          >
                            <span className={`item-type-icon ${item.type}`} aria-hidden="true">{icons[item.type]}</span>
                            <span className="map-route-content">
                              <strong>{item.title}</strong>
                              <span className="map-route-stops">{route.from} <span aria-hidden="true">→</span> {route.to}</span>
                              <span className="map-route-schedule">{date ? formatShortDate(date) : "Date not set"}{time ? ` · ${time}` : ""} · {labels[item.type]}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="map-routes-empty">Your flights and transfers with complete start and end locations will appear here in date order.</p>
                  )}
                </section>
              </div>
            </>
          )}

          {!loading && activeTrip && view !== "overview" && view !== "map" && (
            <>
              <div className="page-heading">
                <div><span className="eyebrow">{view === "research" ? "COLLECT YOUR CURIOSITY" : "THE WHOLE TRIP, IN ONE PLACE"}</span><h1>{view === "research" ? "Research & links" : "Your itinerary"}</h1><p>{activeTrip.name} · {activeTrip.destination}</p></div>
                <div className="trip-dates"><span className="date-icon">▦</span>{dateRange(activeTrip.startDate, activeTrip.endDate)}</div>
              </div>
              {view === "itinerary" && <ItineraryPlanner key={activeTrip.id} trip={activeTrip} onSaved={(added, skipped) => {
                void refreshTrips();
                setToast(added ? `Added ${added} itinerary item${added === 1 ? "" : "s"}.${skipped ? ` Skipped ${skipped} already in your trip.` : ""}` : "The selected items are already in your trip.");
                window.setTimeout(() => setToast(""), 4200);
              }} />}
              <div className="tabbar" role="tablist" aria-label="Filter itinerary">
                {tabs.map((tab) => <button key={tab.id} className={`tab-button ${activeTab === tab.id && (view !== "research" || tab.id === "research") ? "is-active" : ""}`} role="tab" aria-selected={activeTab === tab.id} onClick={() => { setActiveTab(tab.id); setView(tab.id === "research" ? "research" : "itinerary"); setQuery(""); }}>
                  {tab.label}<span className="tab-count">{tab.id === "all" ? activeTrip.items.length : count(tab.id)}</span>
                </button>)}
              </div>
              {view === "research" && <form className="research-toolbar" onSubmit={searchWeb}><label className="search-box"><span aria-hidden="true">⌕</span><input aria-label="Search the web" value={researchQuery} onChange={(event) => setResearchQuery(event.target.value)} placeholder={`Search the web about ${activeTrip.destination}…`} required /></label><button className="button button-primary">Search web ↗</button></form>}
              <div className="item-toolbar"><h2>{view === "research" ? "Research" : tabs.find((tab) => tab.id === activeTab)?.label}</h2><label className="search-box"><span aria-hidden="true">⌕</span><input placeholder="Find in your trip..." value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Filter trip details" /></label></div>
              {view === "itinerary" && activeTab === "place" ? (
                <div className="table-scroll">
                  <table className="items-table places-table">
                    <thead><tr><th>Place</th><th>Area</th><th>Visit</th><th>Photo</th><th className="price-column">Price</th><th><span className="sr-only">Actions</span></th></tr></thead>
                    <tbody>
                      {items.map((item) => {
                        const imageUrl = safeExternalUrl(item.details?.imageUrl);
                        return (
                          <tr key={item.id}>
                            <td><strong className="place-name">{item.title}</strong>{safeExternalUrl(item.details?.url) && <a className="item-link" href={safeExternalUrl(item.details?.url) ?? undefined} target="_blank" rel="noopener noreferrer">Open saved link ↗</a>}</td>
                            <td data-label="Area">{item.details?.location || "—"}</td>
                            <td data-label="Visit">{scheduleLabel(item) || "—"}</td>
                            <td data-label="Photo">{imageUrl ? <a href={imageUrl} target="_blank" rel="noopener noreferrer"><img className="place-table-image" src={imageUrl} alt={`${item.title} photo`} loading="lazy" /></a> : <span className="photo-empty">No photo</span>}</td>
                            <td className="price-column" data-label="Price">{money(item.priceMinorUnits, activeTrip.currency)}</td>
                            <td><div className="item-actions"><button title="Edit" aria-label={`Edit ${item.title}`} onClick={() => editItem(item)}>✎</button><button title="Delete" aria-label={`Delete ${item.title}`} onClick={() => void deleteItem(item)}>🗑</button></div></td>
                          </tr>
                        );
                      })}
                      {!items.length && <tr className="table-empty-row"><td className="table-empty" colSpan={6}><strong>{query ? "Nothing found just yet" : "No places added yet"}</strong><p>{query ? "Try another search or clear the filter." : "Save places you want to visit, add a photo, and keep the details and cost together."}</p>{!query && <button className="button button-primary" onClick={() => openNewItem("place")}>＋ Add a place</button>}</td></tr>}
                    </tbody>
                  </table>
                </div>
              ) : <div className="table-scroll">
                <table className="items-table">
                  <thead><tr><th>Plan</th><th>Type</th><th>Date</th><th>Details</th><th className="price-column">Price</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td><div className="table-plan"><span className={`item-type-icon ${item.type}`} aria-hidden="true">{icons[item.type]}</span><div><strong>{item.title}</strong>{safeExternalUrl(item.details?.url) && <a className="item-link" href={safeExternalUrl(item.details?.url) ?? undefined} target="_blank" rel="noopener noreferrer">Open saved link ↗</a>}</div></div></td>
                        <td data-label="Type"><span className="type-pill">{labels[item.type]}</span></td>
                        <td data-label="Date">{scheduleLabel(item) || "—"}</td>
                        <td className="details-cell" data-label="Details">{detailSummary(item) || item.details?.notes || "—"}</td>
                        <td className="price-column" data-label="Price">{money(item.priceMinorUnits, activeTrip.currency)}</td>
                        <td><div className="item-actions"><button title="Edit" aria-label={`Edit ${item.title}`} onClick={() => editItem(item)}>✎</button><button title="Delete" aria-label={`Delete ${item.title}`} onClick={() => void deleteItem(item)}>🗑</button></div></td>
                      </tr>
                    ))}
                    {!items.length && <tr className="table-empty-row"><td className="table-empty" colSpan={6}><strong>{query ? "Nothing found just yet" : "No details added yet"}</strong><p>{query ? "Try another search or clear the filter." : activeTab === "note" ? "Save packing reminders, travel tips, or anything you want to remember." : "Add a booking, place, research link, or note to start building your trip."}</p>{!query && <button className="button button-primary" onClick={() => openNewItem(view === "research" ? "research" : activeTab === "all" ? undefined : activeTab)}>＋ Add a detail</button>}</td></tr>}
                  </tbody>
                </table>
              </div>}
              <div className="table-total"><span>Planned total</span><strong>{money(tripTotal, activeTrip.currency)}</strong></div>
            </>
          )}
        </section>
      </main>

      {tripModal && <div className="modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTripModal(false); }}>
        <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="trip-modal-title">
          <button type="button" className="modal-close" onClick={() => setTripModal(false)} aria-label="Close">×</button>
          <span className="eyebrow">A NEW ADVENTURE</span><h2 id="trip-modal-title">{editingTrip ? "Edit your trip" : "Where to next?"}</h2><p className="modal-intro">Start with the basics. You can add all the details as you go.</p>
          <form onInvalid={(event) => { const field = event.target as HTMLInputElement; setFormError(field.validationMessage || "Check the required fields."); }} onSubmit={(event) => { setFormError(""); void submitTrip(event); }}>
            {formError && <p role="alert" className="field-hint">{formError}</p>}
            <label className="field-label">Trip name (required)<input name="name" required maxLength={60} defaultValue={editingTrip?.name ?? ""} placeholder="A week in Lisbon" /></label>
            <label className="field-label">Destination (required)<input name="destination" required maxLength={80} defaultValue={editingTrip?.destination ?? ""} placeholder="Lisbon, Portugal" /></label>
            <div className="field-grid">
              <label className="field-label">Start date<input name="startDate" type="date" defaultValue={editingTrip?.startDate?.slice(0, 10) ?? ""} /></label>
              <label className="field-label">End date<input name="endDate" type="date" defaultValue={editingTrip?.endDate?.slice(0, 10) ?? ""} /></label>
            </div>
            <div className="field-grid">
              <label className="field-label">Travelers<input name="travelers" type="number" min={1} max={30} defaultValue={editingTrip?.travelers ?? 2} /></label>
              <label className="field-label">Price currency<select name="currency" defaultValue={editingTrip?.currency ?? activeTrip?.currency ?? "USD"}><option>USD</option><option>EUR</option><option>GBP</option><option>INR</option><option>CAD</option><option>AUD</option><option>JPY</option></select></label>
            </div>
            <p className="field-hint">All prices use this currency. Changing it later does not convert saved amounts.</p>
            <div className="modal-actions">{editingTrip && <button type="button" className="button button-danger" onClick={() => void deleteTrip()}>Delete trip</button>}<button type="button" className="button button-quiet" onClick={() => setTripModal(false)}>Cancel</button><button type="submit" className="button button-primary">{editingTrip ? "Save changes" : "Create trip"} →</button></div>
          </form>
        </div>
      </div>}

      {itemModal && activeTrip && <div className="modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setItemModal(false); }}>
        <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="item-modal-title">
          <button type="button" className="modal-close" onClick={() => setItemModal(false)} aria-label="Close">×</button>
          <span className="eyebrow">MAKE IT YOURS</span><h2 id="item-modal-title">{editingItem ? "Edit trip detail" : "Add to your trip"}</h2><p className="modal-intro">Keep all the important details in one easy-to-find place.</p>
          <form onInvalid={(event) => { const field = event.target as HTMLInputElement; setFormError(field.validationMessage || "Check the required fields."); }} onSubmit={(event) => { setFormError(""); void submitItem(event); }}>
            {formError && <p role="alert" className="field-hint">{formError}</p>}
            <label className="field-label">What are you adding?<select value={itemType} onChange={(event) => setItemType(event.target.value as ItemType)} disabled={Boolean(editingItem)}>{itemTypes.map((type) => <option value={type} key={type}>{icons[type]}　{labels[type]}</option>)}</select></label>
            <label className="field-label">Name (required)<input name="title" required maxLength={140} value={itemTitle} onChange={(event) => setItemTitle(event.target.value)} placeholder={itemType === "flight" ? "e.g. British Airways BA123" : itemType === "stay" ? "e.g. Casa do Mercado" : itemType === "guide" ? "e.g. Maya Chen" : "Give this detail a name"} /></label>
            <div className="field-grid">
              <label className="field-label">Price ({activeTrip.currency})<input name="price" type="number" min={0} step={10 ** -currencyFractionDigits(activeTrip.currency)} defaultValue={editingItem?.priceMinorUnits == null ? "" : (editingItem.priceMinorUnits / (10 ** currencyFractionDigits(activeTrip.currency))).toFixed(currencyFractionDigits(activeTrip.currency))} placeholder="0.00" /></label>
              <div className="field-hint price-hint">Optional. Leave blank if you don't know it yet.</div>
            </div>
            {itemType === "place" && <div className="place-image-search">
              <a className="button button-quiet" href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${itemTitle || "places to visit"} ${activeTrip.destination}`)}`} target="_blank" rel="noopener noreferrer">Search Google Images ↗</a>
              <p>Choose an image you have permission to use, then paste its direct image URL below.</p>
            </div>}
            {renderItemFormFields()}
            <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setItemModal(false)}>Cancel</button><button type="submit" className="button button-primary">{editingItem ? "Save changes" : "Save to trip"} →</button></div>
          </form>
        </div>
      </div>}
      {toast && <div className="toast is-visible" role="status">{toast}</div>}
    </div>
  );
}

export default App;

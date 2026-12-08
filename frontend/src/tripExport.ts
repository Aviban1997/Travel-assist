import { jsPDF } from "jspdf";

type Point = [number, number];
export type ExportMap = {
  image?: { jpeg: string; width: number; height: number };
  paths: { coordinates: Point[]; dashed: boolean }[];
  stops: { name: string; point: Point }[];
};
type Report = {
  name: string;
  destination: string;
  dates: string;
  rows: { day: string; time: string; title: string; type: string; detail: string; notes?: string; url?: string; phone?: string }[];
  legs: { from: string; to: string; flight: boolean }[];
  map?: ExportMap;
};

const margin = 42;
const width = 511;
const bottom = 781;
const strip = (s: string) => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").replace(/₹/g, "INR ").replace(/→/g, " to ").replace(/[–—]/g, "-");

export function createTripPdf(report: Report) {
  const pdf = new jsPDF({ unit: "pt", format: "a4", compress: true, putOnlyUsedFonts: true });
  let y = 48;
  pdf.setProperties({ title: strip(report.name) + " | Wayfare itinerary" });

  function newPage() {
    pdf.addPage();
    y = 48;
    write("WAYFARE  /  " + report.name.replace(/\s+/g, " ").slice(0, 95), 9, true);
    y += 12;
  }
  function space(points: number) {
    if (y + points > bottom) newPage();
  }
  function write(value: string, size = 10, bold = false, color: [number, number, number] = [30, 51, 43]) {
    const clean = strip(value).trim();
    if (!clean) return;
    const leading = size * 1.34;
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(clean, width) as string[];
    for (const line of lines) {
      space(leading);
      pdf.setFont("helvetica", bold ? "bold" : "normal");
      pdf.setFontSize(size);
      pdf.setTextColor(...color);
      pdf.text(line, margin, y);
      y += leading;
    }
  }
  function section(title: string) {
    space(54);
    y += 14;
    write(title, 18, true);
    y += 5;
  }
  function link(label: string, url?: string) {
    if (!url) return;
    try {
      const safe = new URL(url);
      if (safe.protocol !== "https:" && safe.protocol !== "http:") return;
      space(17);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(10);
      pdf.setTextColor(23, 99, 72);
      pdf.textWithLink(label, margin, y, { url: safe.href });
      y += 15;
    } catch { /* A malformed saved link must not prevent exporting the trip. */ }
  }

  write("WAYFARE  /  TRIP ITINERARY", 10, true, [23, 99, 72]);
  y += 8;
  write(report.name, 27, true);
  write([report.destination, report.dates].filter(Boolean).join("  |  "), 12);
  section("Journey map");

  const map = report.map;
  let drewImage = false;
  if (map?.image) {
    const { jpeg, width: imageWidth, height: imageHeight } = map.image;
    const h = Math.min(260, width * imageHeight / imageWidth);
    const w = h * imageWidth / imageHeight;
    space(h + 35);
    try {
      pdf.addImage(jpeg, "JPEG", margin + (width - w) / 2, y, w, h);
      y += h + 14;
      write("Map snapshot of your current view. © OpenStreetMap contributors, © CARTO.", 8);
      drewImage = true;
    } catch { /* Fall back to geography drawn from the resolved route. */ }
  }
  if (!drewImage && map?.stops.length) {
    const x0 = margin, y0 = y, h = 190;
    const mercator = (p: Point) => {
      const lat = Math.max(-85, Math.min(85, p[1])) * Math.PI / 180;
      return Math.log(Math.tan(Math.PI / 4 + lat / 2)) * 180 / Math.PI;
    };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    function bound(p: Point) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      const lat = mercator(p);
      minY = Math.min(minY, lat); maxY = Math.max(maxY, lat);
    }
    map.stops.forEach(s => bound(s.point));
    map.paths.forEach(path => path.coordinates.forEach(bound));
    const scale = Math.min((width - 48) / Math.max(maxX - minX, 0.01), (h - 40) / Math.max(maxY - minY, 0.01));
    const project = (p: Point): Point => [
      x0 + width / 2 + (p[0] - (minX + maxX) / 2) * scale,
      y0 + h / 2 - (mercator(p) - (minY + maxY) / 2) * scale,
    ];
    pdf.setFillColor(231, 241, 233);
    pdf.roundedRect(x0, y0, width, h, 10, 10, "F");
    for (const path of map.paths) {
      const points = path.coordinates.map(project);
      pdf.setLineWidth(1.8);
      pdf.setDrawColor(40, 115, 87);
      pdf.setLineDashPattern(path.dashed ? [5, 4] : [], 0);
      if (points.length > 1) {
        pdf.lines(points.slice(1).map(([x, yy], i) => [x - points[i][0], yy - points[i][1]]), points[0][0], points[0][1]);
      }
    }
    pdf.setLineDashPattern([], 0);
    map.stops.forEach((stop, i) => {
      const [x, yy] = project(stop.point);
      pdf.setFillColor(26, 85, 63);
      pdf.circle(x, yy, 8, "F");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8);
      pdf.setTextColor(255);
      pdf.text(String(i + 1), x, yy + 2.8, { align: "center" });
    });
    y += h + 15;
    write("Route overview without basemap. Dashed lines are flights or approximate routes.", 8);
  } else if (!drewImage) {
    if (report.legs.length) {
      write("Saved route diagram (not to scale). Geographic map data was unavailable.", 9);
      for (const leg of report.legs) {
        space(48);
        const top = y;
        pdf.setFillColor(231, 241, 233);
        pdf.roundedRect(margin, top - 11, width, 39, 7, 7, "F");
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(10);
        pdf.setTextColor(26, 85, 63);
        const labelWidth = width / 2 - 30;
        pdf.text(pdf.splitTextToSize(strip(leg.from), labelWidth).slice(0, 2), margin + 12, top + 3);
        pdf.text(pdf.splitTextToSize(strip(leg.to), labelWidth).slice(0, 2), margin + width / 2 + 17, top + 3);
        const middle = margin + width / 2;
        pdf.setDrawColor(40, 115, 87);
        pdf.setLineWidth(1.2);
        pdf.line(middle - 10, top + 4, middle + 8, top + 4);
        pdf.line(middle + 3, top, middle + 8, top + 4);
        pdf.line(middle + 8, top + 4, middle + 3, top + 8);
        y += 47;
      }
    } else {
      write("No mapped flights or transfers have been added to this trip yet.");
    }
  }
  if (map?.stops.length) write("Map stops: " + map.stops.map((stop, i) => (i + 1) + ". " + stop.name).join("  |  "), 9);
  for (const [i, leg] of report.legs.entries()) {
    space(30);
    write((i + 1) + ". " + leg.from + " to " + leg.to + "  (" + (leg.flight ? "Flight" : "Transfer") + ")", 10, true);
    if (!leg.flight) {
      link("Open directions in Google Maps", "https://www.google.com/maps/dir/?api=1&origin=" + encodeURIComponent(leg.from) + "&destination=" + encodeURIComponent(leg.to));
    }
  }

  section("Day-by-day itinerary");
  let day = "";
  if (!report.rows.length) write("No itinerary items have been added yet.");
  for (const row of report.rows) {
    if (row.day !== day) {
      day = row.day;
      space(52);
      y += 7;
      write(day, 13, true, [23, 99, 72]);
    }
    space(22 + (row.detail ? 14 : 0) + (row.notes && row.notes !== row.detail ? 13 : 0) + (row.phone ? 13 : 0) + (row.url ? 17 : 0));
    write([row.time, row.title, row.type].filter(Boolean).join("  |  "), 11, true);
    write(row.detail);
    if (row.notes && row.notes !== row.detail) write(row.notes, 9);
    if (row.phone) write("Phone: " + row.phone, 9);
    link("Open saved booking or resource", row.url);
    y += 7;
  }

  const total = pdf.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    pdf.setPage(i);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(91, 106, 98);
    pdf.text("WAYFARE", margin, 812);
    pdf.text(i + " / " + total, margin + width, 812, { align: "right" });
  }
  return pdf;
}

export function downloadTripPdf(report: Report) {
  const filename = report.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "wayfare";
  createTripPdf(report).save(filename + "-itinerary-and-map.pdf");
}

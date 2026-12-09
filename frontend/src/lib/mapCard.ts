/**
 * A one-image pitch map to send on (WhatsApp, messages): where every tracked ball pitched, the speeds, the lengths and
 * lines and how many would have hit the stumps. 1080 × 1350 (4:5), drawn on a canvas like the summary card.
 */
import { LENGTHS } from "./flight";
import { STUMP_X } from "./camcal";
import { LINE_LABEL, mapWords, type MapBall, type MapSummary } from "./pitchmap";

const W = 1080, H = 1350, PAD = 64;
const C = { bg: "#0b0b0c", card: "#151517", line: "#2d2d32", text: "#f4f4f5", muted: "#a1a1aa", faint: "#8b8b93", accent: "#3ddc97", red: "#e11d48" };
const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const BAND_COLOURS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6"];
const FAR = 14;

/** What the card says, apart from the drawing: worked out here so it can be checked without a canvas. */
export function mapCardText(s: MapSummary, o: { name?: string | null; when?: string | null; batter: "right" | "left" }) {
  return {
    title: o.name ? `${o.name}'s pitch map` : "Pitch map",
    sub: `${s.balls} ${s.balls === 1 ? "ball" : "balls"} tracked${o.when ? ` · ${o.when}` : ""} · to a ${o.batter}-hander`,
    average: Math.round(s.kmh.mean), fastest: s.balls > 1 ? Math.round(s.kmh.best) : null,
    stumps: s.called > 0 ? `${s.hitting} of ${s.called} would have hit the stumps` : null,
    words: mapWords(s),
  };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lh: number, maxLines = 4): number {
  let line = "", n = 0;
  for (const w of text.split(/\s+/)) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > width && line) {
      if (++n === maxLines) { ctx.fillText(`${line}…`, x, y); return y + lh; }
      ctx.fillText(line, x, y); y += lh; line = w;
    } else line = test;
  }
  if (line) { ctx.fillText(line, x, y); y += lh; }
  return y;
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderMapCard(balls: MapBall[], s: MapSummary, o: { name?: string | null; when?: string | null; batter: "right" | "left" }): Promise<Blob> {
  try { await document.fonts?.ready; } catch { /* system fonts then */ }
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  const t = mapCardText(s, o);
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);

  // the name of the thing
  ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(PAD + 22, 86, 22, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(PAD + 8, 86, 20, -0.9, 0.9); ctx.stroke();
  ctx.fillStyle = C.text; ctx.font = `700 34px ${FONT}`; ctx.fillText("Seamly", PAD + 58, 98);
  ctx.fillStyle = C.text; ctx.font = `700 46px ${FONT}`; wrap(ctx, t.title, PAD, 190, W - 2 * PAD, 52, 1);
  ctx.fillStyle = C.muted; ctx.font = `500 25px ${FONT}`; ctx.fillText(t.sub, PAD, 232);

  // the pitch, from above: the batter's stumps at the top
  const MX = PAD, MY = 286, MW = 440, MH = 900, m = (MH - 40) / (FAR + 0.4), WX = (MW - 36) / (3 * m), cx = MX + MW / 2, top = MY + 20 + 0.4 * m;
  const X = (x: number) => cx + Math.max(-1.5, Math.min(1.5, x)) * m * WX, Y = (len: number) => top + Math.max(-0.4, Math.min(FAR, len)) * m;
  ctx.fillStyle = C.card; roundRect(ctx, MX, MY, MW, MH, 22); ctx.fill();
  ctx.fillStyle = "#c8b48a"; ctx.globalAlpha = 0.16; ctx.fillRect(X(-1.5), Y(-0.4), 3 * m * WX, (FAR + 0.4) * m); ctx.globalAlpha = 1;
  LENGTHS.forEach((b, i) => {
    ctx.fillStyle = BAND_COLOURS[i]; ctx.globalAlpha = 0.22; ctx.fillRect(X(-1.5), Y(b.from), 3 * m * WX, (b.to - b.from) * m); ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(244,244,245,0.72)"; ctx.font = `600 18px ${FONT}`; ctx.fillText(b.name, X(-1.5) + 10, Y(b.from) + 26);
  });
  ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(X(-1.32), Y(0)); ctx.lineTo(X(1.32), Y(0)); ctx.moveTo(X(-1.5), Y(1.22)); ctx.lineTo(X(1.5), Y(1.22)); ctx.stroke();
  ctx.fillStyle = "#fde68a";
  for (const sx of [-STUMP_X, 0, STUMP_X]) { ctx.beginPath(); ctx.arc(X(sx), Y(0), 5, 0, Math.PI * 2); ctx.fill(); }
  if (s.group) {
    ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.setLineDash([8, 7]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(X(s.group.centre[0]), Y(s.group.centre[1]), Math.max(8, s.group.line * m * WX), Math.max(8, s.group.length * m), 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const b of balls) {
    if (b.length === null || b.line === null) continue;
    ctx.beginPath(); ctx.arc(X(b.line), Y(b.length), 9, 0, Math.PI * 2);
    ctx.fillStyle = b.hitting === "hitting" ? C.red : "rgba(244,244,245,0.92)"; ctx.fill();
    ctx.strokeStyle = "#0b0b0c"; ctx.lineWidth = 2.5; ctx.stroke();
  }
  ctx.fillStyle = C.faint; ctx.font = `500 17px ${FONT}`;
  ctx.fillText("batter's stumps", MX + 16, MY + 22); ctx.fillText("towards the bowler", MX + 16, MY + MH - 12);

  // the figures
  const RX = MX + MW + 44, RW = W - PAD - RX;
  let y = MY + 62;
  const big = (label: string, value: string, unit: string, x: number) => {
    ctx.fillStyle = C.muted; ctx.font = `600 20px ${FONT}`; ctx.fillText(label.toUpperCase(), x, y - 62 + 20);
    ctx.fillStyle = C.text; ctx.font = `800 76px ${FONT}`; ctx.fillText(value, x, y + 44);
    const vw = ctx.measureText(value).width;
    ctx.fillStyle = C.muted; ctx.font = `500 24px ${FONT}`; ctx.fillText(unit, x + vw + 8, y + 44);
  };
  big("Average", String(t.average), "km/h", RX);
  if (t.fastest !== null) big("Fastest", String(t.fastest), "km/h", RX + RW / 2 + 10);
  y += 110;
  const bars = (title: string, rows: { label: string; n: number; pct: number; colour: string }[]) => {
    ctx.fillStyle = C.muted; ctx.font = `600 20px ${FONT}`; ctx.fillText(title.toUpperCase(), RX, y); y += 16;
    for (const r of rows) {
      y += 34;
      ctx.fillStyle = C.text; ctx.font = `500 23px ${FONT}`; ctx.fillText(r.label, RX, y);
      ctx.textAlign = "right"; ctx.fillStyle = C.muted; ctx.fillText(String(r.n), RX + RW, y); ctx.textAlign = "left";
      y += 12;
      ctx.fillStyle = C.line; roundRect(ctx, RX, y, RW, 10, 5); ctx.fill();
      if (r.pct > 0) { ctx.fillStyle = r.colour; roundRect(ctx, RX, y, Math.max(10, (RW * r.pct) / 100), 10, 5); ctx.fill(); }
      y += 14;
    }
    y += 44;
  };
  if (s.pitched > 0) {
    bars("Length", s.bands.map((b, i) => ({ label: b.name, n: b.n, pct: b.pct, colour: BAND_COLOURS[i] })));
    bars(`Line to a ${o.batter}-hander`, s.lines.map((l) => ({ label: LINE_LABEL[l.key], n: l.n, pct: l.pct, colour: C.accent })));
  }
  if (t.stumps) {
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(RX + 9, y - 8, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.text; ctx.font = `600 25px ${FONT}`; y = wrap(ctx, t.stumps, RX + 30, y, RW - 30, 32, 2) + 14;
  }
  if (t.words && y < MY + MH - 60) { ctx.fillStyle = C.muted; ctx.font = `500 23px ${FONT}`; wrap(ctx, t.words, RX, y + 8, RW, 31, Math.max(1, Math.floor((MY + MH - y) / 31))); }

  ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, H - 92); ctx.lineTo(W - PAD, H - 92); ctx.stroke();
  ctx.fillStyle = C.muted; ctx.font = `600 24px ${FONT}`; ctx.fillText(`Free ball tracking at ${location.host}`, PAD, H - 50);
  ctx.fillStyle = C.faint; ctx.font = `500 18px ${FONT}`; ctx.textAlign = "right";
  ctx.fillText("Measured from phone video · each ball has its own ±", W - PAD, H - 50); ctx.textAlign = "left";
  return await new Promise<Blob>((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image."))), "image/png"));
}

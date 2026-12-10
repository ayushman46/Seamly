/**
 * A one-image pitch map to send on (WhatsApp, messages): where every tracked ball pitched, the speeds, the lengths and
 * lines and how many would have hit the stumps. 1080 × 1350 (4:5), drawn on a canvas like the summary card.
 */
import { LENGTHS, STUMP_H } from "./flight";
import { STUMP_X } from "./camcal";
import { LINE_LABEL, TARGETS, mapWords, releaseSummary, targetHits, targetZone, type MapBall, type MapSummary, type TargetKey } from "./pitchmap";

const W = 1080, H = 1350, PAD = 64;
const C = { bg: "#0b0b0c", card: "#151517", line: "#2d2d32", text: "#f4f4f5", muted: "#a1a1aa", faint: "#8b8b93", accent: "#3ddc97", red: "#e11d48" };
const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const BAND_COLOURS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6"];
const FAR = 14;

export interface CardOpts { name?: string | null; when?: string | null; batter: "right" | "left"; target?: TargetKey | null }
/** The target line of the card: how many balls landed in the chosen zone. */
export function targetText(balls: MapBall[], key: TargetKey, batter: "right" | "left"): string | null {
  const h = targetHits(balls, key, batter), name = TARGETS.find((t) => t.key === key)?.name;
  return h.n > 0 && name ? `${h.hit} of ${h.n} in the target: ${name.charAt(0).toLowerCase()}${name.slice(1)}` : null;
}
/** What the card says, apart from the drawing: worked out here so it can be checked without a canvas. */
export function mapCardText(s: MapSummary, o: CardOpts) {
  return {
    title: o.name ? `${o.name}'s pitch map` : "Pitch map",
    sub: `${s.balls} ${s.balls === 1 ? "ball" : "balls"} tracked${o.when ? ` · ${o.when}` : ""} · to a ${o.batter}-hander`,
    average: Math.round(s.kmh.mean), fastest: s.balls > 1 ? Math.round(s.kmh.best) : null,
    stumps: s.called > 0 ? `${s.hitting} of ${s.called} would have hit the stumps` : null,
    words: mapWords(s),
  };
}
/** The release in a few short lines for the card's small panel. */
export function releaseLines(balls: MapBall[]): string[] {
  const r = releaseSummary(balls);
  if (!r) return [];
  const out = [`Let go ${r.height.toFixed(2)} m up,`, Math.abs(r.x) < 0.05 ? "over middle stump" : `${Math.round(Math.abs(r.x) * 100)} cm ${r.x < 0 ? "left" : "right"} of middle`];
  if (r.sdX !== null && r.sdHeight !== null) out.push(`moving ${Math.round(r.sdX * 100)} cm across,`, `${Math.round(r.sdHeight * 100)} cm up and down`);
  return out;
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

export async function renderMapCard(balls: MapBall[], s: MapSummary, o: CardOpts): Promise<Blob> {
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
  const atStumps = balls.filter((b) => typeof b.atX === "number" && typeof b.height === "number"), rel = releaseLines(balls);
  const extras = atStumps.length > 0 || rel.length > 0;   // a band of two small pictures under the map
  const MX = PAD, MY = 286, MW = 440, MH = extras ? 740 : 900, m = (MH - 40) / (FAR + 0.4), WX = (MW - 36) / (3 * m), cx = MX + MW / 2, top = MY + 20 + 0.4 * m;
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
  if (o.target) {
    const z = targetZone(o.target, o.batter);
    ctx.fillStyle = "rgba(61,220,151,0.22)"; ctx.fillRect(X(z.x0), Y(z.from), X(z.x1) - X(z.x0), (z.to - z.from) * m);
    ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2.5; ctx.strokeRect(X(z.x0), Y(z.from), X(z.x1) - X(z.x0), (z.to - z.from) * m);
  }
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
  let y = MY + (extras ? 56 : 62);
  const big = (label: string, value: string, unit: string, x: number) => {
    ctx.fillStyle = C.muted; ctx.font = `600 20px ${FONT}`; ctx.fillText(label.toUpperCase(), x, y - 62 + 20);
    ctx.fillStyle = C.text; ctx.font = `800 76px ${FONT}`; ctx.fillText(value, x, y + 44);
    const vw = ctx.measureText(value).width;
    ctx.fillStyle = C.muted; ctx.font = `500 24px ${FONT}`; ctx.fillText(unit, x + vw + 8, y + 44);
  };
  big("Average", String(t.average), "km/h", RX);
  if (t.fastest !== null) big("Fastest", String(t.fastest), "km/h", RX + RW / 2 + 10);
  y += extras ? 88 : 110;
  const rowUp = extras ? 28 : 34, barGap = extras ? 11 : 12, rowDown = extras ? 11 : 14, gap = extras ? 26 : 44;
  const bars = (title: string, rows: { label: string; n: number; pct: number; colour: string }[]) => {
    ctx.fillStyle = C.muted; ctx.font = `600 20px ${FONT}`; ctx.fillText(title.toUpperCase(), RX, y); y += 16;
    for (const r of rows) {
      y += rowUp;
      ctx.fillStyle = C.text; ctx.font = `500 23px ${FONT}`; ctx.fillText(r.label, RX, y);
      ctx.textAlign = "right"; ctx.fillStyle = C.muted; ctx.fillText(String(r.n), RX + RW, y); ctx.textAlign = "left";
      y += barGap;
      ctx.fillStyle = C.line; roundRect(ctx, RX, y, RW, 10, 5); ctx.fill();
      if (r.pct > 0) { ctx.fillStyle = r.colour; roundRect(ctx, RX, y, Math.max(10, (RW * r.pct) / 100), 10, 5); ctx.fill(); }
      y += rowDown;
    }
    y += gap;
  };
  if (s.pitched > 0) {
    bars("Length", s.bands.map((b, i) => ({ label: b.name, n: b.n, pct: b.pct, colour: BAND_COLOURS[i] })));
    bars(`Line to a ${o.batter}-hander`, s.lines.map((l) => ({ label: LINE_LABEL[l.key], n: l.n, pct: l.pct, colour: C.accent })));
  }
  if (t.stumps) {
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(RX + 9, y - 8, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.text; ctx.font = `600 25px ${FONT}`; y = wrap(ctx, t.stumps, RX + 30, y, RW - 30, 32, 2) + 14;
  }
  // (beside the small pictures there is room for the first half of the sentence only)
  const aimed = o.target ? targetText(balls, o.target, o.batter) : null;
  if (aimed) {
    ctx.fillStyle = C.accent; ctx.fillRect(RX, y - 22, 18, 18);
    ctx.fillStyle = C.text; ctx.font = `600 23px ${FONT}`; y = wrap(ctx, aimed, RX + 30, y - 6, RW - 30, 30, 2) + 16;
  }
  const words = t.words && extras ? t.words.replace(/ \(they vary.*$/, ".") : t.words, wordsEnd = extras ? MY + MH + 6 : H - 120;
  if (words && y + 8 + 31 <= wordsEnd + 31) { ctx.fillStyle = C.muted; ctx.font = `500 23px ${FONT}`; wrap(ctx, words, RX, y + 8, RW, 31, Math.max(1, Math.floor((wordsEnd - y) / 31))); }

  if (extras) {
    const BY = MY + MH + 20, BH = H - 92 - 22 - BY, BW = (W - 2 * PAD - 24) / 2;
    const panel = (x0: number, caption: string) => {
      ctx.fillStyle = C.card; roundRect(ctx, x0, BY, BW, BH, 18); ctx.fill();
      ctx.fillStyle = C.faint; ctx.font = `500 16px ${FONT}`; ctx.fillText(caption, x0 + 14, BY + 24);
    };
    const stumps = (px: number, gy: number, k: number, half: number) => {
      ctx.fillStyle = "#fcd34d";
      for (const sx of [-STUMP_X, 0, STUMP_X]) ctx.fillRect(px + sx * k - 0.019 * k, gy - STUMP_H * k, 0.038 * k, STUMP_H * k);
      ctx.strokeStyle = "#3f6b4f"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(px - half, gy); ctx.lineTo(px + half, gy); ctx.stroke();
    };
    let x0 = PAD;
    if (atStumps.length) {
      // every ball at the batter's stumps, from the bowler's end
      panel(x0, "at the stumps · from the bowler's end");
      const k = Math.min(100, (BH - 62) / 1.4), px = x0 + 160, gy = BY + BH - 22;
      stumps(px, gy, k, 150);
      for (const b of atStumps) {
        ctx.beginPath(); ctx.arc(px + Math.max(-1.35, Math.min(1.35, b.atX!)) * k, gy - Math.max(0.03, Math.min(1.4, b.height!)) * k, 7, 0, Math.PI * 2);
        ctx.fillStyle = b.hitting === "hitting" ? C.red : b.hitting === "close" ? "#f59e0b" : "#94a3b8"; ctx.fill();
        ctx.strokeStyle = "#0b0b0c"; ctx.lineWidth = 2; ctx.stroke();
      }
      ctx.fillStyle = C.faint; ctx.font = `500 15px ${FONT}`;
      ctx.fillText(o.batter === "right" ? "off" : "leg", x0 + 14, gy + 16); ctx.textAlign = "right"; ctx.fillText(o.batter === "right" ? "leg" : "off", x0 + 306, gy + 16); ctx.textAlign = "left";
      let ly = BY + 62;
      for (const [colour, label, n] of [[C.red, "hitting", atStumps.filter((b) => b.hitting === "hitting").length], ["#94a3b8", "missing", atStumps.filter((b) => b.hitting === "missing").length], ["#f59e0b", "too close", atStumps.filter((b) => b.hitting === "close").length]] as [string, string, number][]) {
        if (!n) continue;
        ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x0 + 336, ly - 6, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = C.text; ctx.font = `500 20px ${FONT}`; ctx.fillText(`${n} ${label}`, x0 + 352, ly);
        ly += 30;
      }
      x0 += BW + 24;
    }
    if (rel.length) {
      // where the hand let go, from behind the bowler
      panel(x0, "release points · from behind the bowler");
      const k = (BH - 58) / 2.6, px = x0 + 150, gy = BY + BH - 22;
      ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]);
      for (const hm of [1, 2]) { ctx.beginPath(); ctx.moveTo(px - 96, gy - hm * k); ctx.lineTo(px + 100, gy - hm * k); ctx.stroke(); }
      ctx.setLineDash([]);
      ctx.fillStyle = C.faint; ctx.font = `500 14px ${FONT}`; ctx.textAlign = "right"; ctx.fillText("1 m", px - 102, gy - k + 5); ctx.fillText("2 m", px - 102, gy - 2 * k + 5); ctx.textAlign = "left";
      stumps(px, gy, k, 100);
      for (const b of balls) {
        if (!b.release) continue;
        ctx.beginPath(); ctx.arc(px + Math.max(-1.8, Math.min(1.8, b.release[0])) * k, gy - Math.max(0.05, Math.min(2.6, b.release[1])) * k, 6, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(244,244,245,0.95)"; ctx.fill(); ctx.strokeStyle = "#0b0b0c"; ctx.lineWidth = 2; ctx.stroke();
      }
      let ly = BY + 64;
      ctx.fillStyle = C.text; ctx.font = `500 18px ${FONT}`;
      for (const line of rel) { ctx.fillText(line, x0 + 272, ly); ly += 27; }
    }
  }

  ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, H - 92); ctx.lineTo(W - PAD, H - 92); ctx.stroke();
  ctx.fillStyle = C.muted; ctx.font = `600 24px ${FONT}`; ctx.fillText(`Free ball tracking at ${location.host}`, PAD, H - 50);
  ctx.fillStyle = C.faint; ctx.font = `500 18px ${FONT}`; ctx.textAlign = "right";
  ctx.fillText("Measured from phone video · each ball has its own ±", W - PAD, H - 50); ctx.textAlign = "left";
  return await new Promise<Blob>((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image."))), "image/png"));
}

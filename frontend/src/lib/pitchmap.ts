/**
 * A bowler's tracked deliveries taken together: where they pitched, on what line, how fast, and how tightly grouped.
 * Each ball comes from a kept ball track (lib/tracker.ts TrackRecord); nothing here measures anything new.
 *
 * Line is metres from middle stump at the bounce, negative towards a right-hander's off side (lib/camcal.ts).
 */
import { LENGTHS, STUMPS_W, lengthName, type LengthName } from "./flight";

export interface MapBall {
  id: string; created: number; name?: string;
  kmh: number; kmhSigma: number;
  length: number | null; line: number | null;
  hitting: "hitting" | "missing" | "close" | null;
  swing: number; deviation: number | null;
  /** Whether the swing and the turn stand clear of their own doubt, where the track says (lib/tracker.ts recordOf). */
  sure?: [boolean, boolean];
  /** At the batter's stumps: how high the ball is and how far across from the middle stump, metres. */
  height?: number | null; atX?: number | null;
  /** Where the ball left the hand: metres across from the bowler's middle stump (the same way round as `line`) and metres up. */
  release?: [number, number] | null;
  unchecked?: boolean;   // tracked with no help and not looked at since
}

export type LineKey = "off" | "stumps" | "leg";
export const LINE_LABEL: Record<LineKey, string> = { off: "Outside off", stumps: "On the stumps", leg: "Down leg" };
/** A ball pitching within the wicket's width plus a ball each side is "on the stumps". */
export const ON_STUMPS = STUMPS_W / 2 + 0.07;

/** Which side of the wicket a ball pitched, for a right- or left-handed batter. */
export function lineKey(line: number, batter: "right" | "left" = "right"): LineKey {
  if (Math.abs(line) <= ON_STUMPS) return "stumps";
  return (line < 0) === (batter === "right") ? "off" : "leg";
}

export interface MapSummary {
  balls: number;                 // tracked balls
  pitched: number;               // of which with a measured bounce
  bands: { name: LengthName; n: number; pct: number }[];
  lines: { key: LineKey; n: number; pct: number }[];
  called: number; hitting: number; close: number;   // balls with a call at the stumps, and how many were hitting / too close to call
  kmh: { mean: number; best: number; slowest: number };
  /** How tightly the balls are grouped: the standard deviation of length and of line, metres (three balls or more). */
  group: { length: number; line: number; centre: [number, number] } | null;
  favourite: LengthName | null;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) * (b - m), 0) / (xs.length - 1)); };

export function summarise(balls: MapBall[], batter: "right" | "left" = "right"): MapSummary | null {
  if (!balls.length) return null;
  const pitched = balls.filter((b) => b.length !== null && b.line !== null) as (MapBall & { length: number; line: number })[];
  const pct = (n: number) => (pitched.length ? Math.round((100 * n) / pitched.length) : 0);
  const bands = LENGTHS.map((band, i) => {
    const n = pitched.filter((b) => b.length >= (i === 0 ? -Infinity : band.from) && (i === LENGTHS.length - 1 || b.length < band.to)).length;
    return { name: band.name, n, pct: pct(n) };
  });
  const lines = (["off", "stumps", "leg"] as LineKey[]).map((key) => {
    const n = pitched.filter((b) => lineKey(b.line, batter) === key).length;
    return { key, n, pct: pct(n) };
  });
  const called = balls.filter((b) => b.hitting !== null);
  const speeds = balls.map((b) => b.kmh);
  const top = bands.reduce((m, b) => (b.n > m.n ? b : m), bands[0]);
  return {
    balls: balls.length, pitched: pitched.length, bands, lines,
    called: called.length, hitting: called.filter((b) => b.hitting === "hitting").length, close: called.filter((b) => b.hitting === "close").length,
    kmh: { mean: mean(speeds), best: Math.max(...speeds), slowest: Math.min(...speeds) },
    group: pitched.length >= 3
      ? { length: sd(pitched.map((b) => b.length)), line: sd(pitched.map((b) => b.line)), centre: [mean(pitched.map((b) => b.line)), mean(pitched.map((b) => b.length))] }
      : null,
    favourite: top.n > 0 ? top.name : null,
  };
}

/** The days the balls were bowled on, newest first, as local date strings with their counts. */
export function days(balls: MapBall[]): { key: string; n: number; first: number }[] {
  const by = new Map<string, { key: string; n: number; first: number }>();
  for (const b of balls) {
    const key = new Date(b.created * 1000).toDateString();
    const d = by.get(key);
    if (d) { d.n++; d.first = Math.min(d.first, b.created); } else by.set(key, { key, n: 1, first: b.created });
  }
  return [...by.values()].sort((a, b) => b.first - a.first);
}

/** One line of plain words on what the map shows, or null when there is too little to say. */
export function mapWords(s: MapSummary): string | null {
  if (s.pitched < 3 || !s.favourite) return null;
  const fav = s.bands.find((b) => b.name === s.favourite)!;
  const g = s.group!;
  const tight = g.length < 0.8 ? "tightly grouped" : g.length < 1.6 ? "fairly well grouped" : "spread out";
  return `${fav.n} of ${s.pitched} pitched on ${fav.name === "Yorker" ? "a yorker length" : fav.name === "Good length" ? "a good length" : fav.name === "Full" ? "a full length" : fav.name === "Short" ? "a short length" : "the back of a length"}; `
    + `the lengths are ${tight} (they vary by about ${g.length.toFixed(1)} m, the lines by ${Math.round(g.line * 100)} cm).`;
}

/** The one-day wide guideline on the off side: 43 cm inside the return crease, so 89 cm from middle stump. */
export const WIDE_OFF = 1.32 - 0.43;
/** Balls that passed the batter's stumps outside the off-side wide guideline (leg-side wides are the umpire's judgement
 * of the batter's stance, and are not counted). `of` is how many balls have a place at the stumps. */
export function offWides(balls: MapBall[], batter: "right" | "left" = "right"): { n: number; of: number; ids: string[] } {
  const seen = balls.filter((b) => typeof b.atX === "number");
  const wide = seen.filter((b) => (batter === "right" ? -b.atX! : b.atX!) > WIDE_OFF);
  return { n: wide.length, of: seen.length, ids: wide.map((b) => b.id) };
}

/** A zone to aim at: a stretch of length (metres from the batter's stumps) and of line (metres, the same sign as a ball's line). */
export type TargetKey = "channel" | "stumps" | "yorker";
export const TARGETS: { key: TargetKey; name: string }[] = [
  { key: "channel", name: "Good length, just outside off" }, { key: "stumps", name: "Good length, on the stumps" }, { key: "yorker", name: "Yorker at the stumps" },
];
export function targetZone(key: TargetKey, batter: "right" | "left" = "right"): { from: number; to: number; x0: number; x1: number } {
  if (key === "yorker") return { from: 0, to: 2, x0: -ON_STUMPS, x1: ON_STUMPS };
  if (key === "stumps") return { from: 6, to: 8, x0: -ON_STUMPS, x1: ON_STUMPS };
  // from off stump to a foot and a bit outside it (off is the negative side for a right-hander)
  const a = STUMPS_W / 2 - 0.04, b = STUMPS_W / 2 + 0.36;
  return batter === "right" ? { from: 6, to: 8, x0: -b, x1: -a } : { from: 6, to: 8, x0: a, x1: b };
}
/** How many of the balls that pitched landed in the zone, and how many more would have with the tracker's own doubt
 * left out of it (those within 30 cm of length or 8 cm of line of the edge: "near"). */
export function targetHits(balls: MapBall[], key: TargetKey, batter: "right" | "left" = "right"): { n: number; hit: number; near: number; ids: string[] } {
  const z = targetZone(key, batter), pitched = balls.filter((b) => b.length !== null && b.line !== null);
  const inside = (b: MapBall, dl: number, dx: number) => b.length! >= z.from - dl && b.length! < z.to + dl && b.line! >= z.x0 - dx && b.line! <= z.x1 + dx;
  const hits = pitched.filter((b) => inside(b, 0, 0));
  return { n: pitched.length, hit: hits.length, near: pitched.filter((b) => !inside(b, 0, 0) && inside(b, 0.3, 0.08)).length, ids: hits.map((b) => b.id) };
}

/** A pitch marked afresh each day moves that day's speeds together by about this much, km/h (docs/ACCURACY.md): two
 * days' averages cannot be told apart more finely than this, however many balls were bowled. */
export const DAY_KMH = 1.5;
/**
 * One day's balls against the day before it: pace, how many pitched on a good length, and how tightly the lengths
 * were grouped. `dayKey` is a days() key, or null for the newest day. Null when either day has fewer than three balls
 * (a difference between two or three balls says nothing).
 *
 * A change is stated only when it is more than twice its own standard error; otherwise the two days are "about the
 * same". (Stating every difference, a bowler who had not changed at all was told of a change in pace on 45 to 80 days
 * in 100, and of a change in grouping or in the good-length share about as often: with a handful of balls a day the
 * averages move that much by themselves.)
 */
export function sinceLast(balls: MapBall[], dayKey: string | null = null): { day: string; before: string; n: number; nBefore: number; text: string } | null {
  const ds = days(balls), i = dayKey === null ? 0 : ds.findIndex((d) => d.key === dayKey);
  if (i < 0 || i + 1 >= ds.length) return null;
  const of = (key: string) => balls.filter((b) => new Date(b.created * 1000).toDateString() === key);
  const ba = of(ds[i].key), bb = of(ds[i + 1].key), a = summarise(ba), b = summarise(bb);
  if (!a || !b || a.balls < 3 || b.balls < 3) return null;
  const parts: string[] = [];
  let unsure = false;   // a difference was there to see, but too small for this many balls
  // pace: the scatter of each day's balls, and the day's own pitch marks
  const dk = a.kmh.mean - b.kmh.mean, ka = Math.round(a.kmh.mean), kb = Math.round(b.kmh.mean);
  const seK = Math.sqrt(sd(ba.map((x) => x.kmh)) ** 2 / a.balls + sd(bb.map((x) => x.kmh)) ** 2 / b.balls + 2 * DAY_KMH * DAY_KMH);
  if (Math.abs(dk) > 2 * seK) parts.push(`${Math.abs(dk).toFixed(0)} km/h ${dk > 0 ? "quicker" : "slower"} on average (${ka}, was ${kb})`);
  else { parts.push(ka === kb ? `about the same pace (${ka} km/h)` : `about the same pace (${ka} km/h, was ${kb})`); unsure ||= ka !== kb; }
  const good = (s: MapSummary) => s.bands.find((x) => x.name === "Good length")!;
  if (a.pitched >= 3 && b.pitched >= 3) {
    // the share on a good length: two shares of so few balls differ by chance (the pooled share says by how much)
    const ga = good(a), gb = good(b), p = (ga.n + gb.n) / (a.pitched + b.pitched);
    const seP = Math.sqrt(p * (1 - p) * (1 / a.pitched + 1 / b.pitched));
    if (Math.abs(ga.n / a.pitched - gb.n / b.pitched) > 2 * seP) parts.push(`${ga.pct}% on a good length (was ${gb.pct}%)`);
    else { parts.push(ga.pct === gb.pct ? `${ga.pct}% on a good length, as before` : `about the same share on a good length (${ga.pct}%, was ${gb.pct}%)`); unsure ||= ga.pct !== gb.pct; }
    if (a.group && b.group) {
      // a spread measured from n balls is itself known to about spread / sqrt(2 (n - 1))
      const d = a.group.length - b.group.length, la = a.group.length.toFixed(1), lb = b.group.length.toFixed(1);
      const seG = Math.sqrt(a.group.length ** 2 / (2 * (a.pitched - 1)) + b.group.length ** 2 / (2 * (b.pitched - 1)));
      if (Math.abs(d) > 2 * seG) parts.push(`lengths ${d < 0 ? "tighter" : "more spread"} (${la} m, was ${lb} m)`);
      else { parts.push(la === lb ? `lengths grouped about the same (${la} m)` : `lengths grouped about the same (${la} m, was ${lb} m)`); unsure ||= la !== lb; }
    }
  }
  return { day: ds[i].key, before: ds[i + 1].key, n: a.balls, nBefore: b.balls, text: parts.join("; ") + "." + (unsure ? ` From ${a.balls} and ${b.balls} balls, differences of this size are not yet a change.` : "") };
}

/** Where the hand lets go, ball after ball: the average place and how far it wanders (standard deviations, three balls or more). */
export interface ReleaseSummary { n: number; x: number; height: number; sdX: number | null; sdHeight: number | null }
export function releaseSummary(balls: MapBall[]): ReleaseSummary | null {
  const r = balls.map((b) => b.release).filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v)));
  if (!r.length) return null;
  const xs = r.map((p) => p[0]), hs = r.map((p) => p[1]);
  return { n: r.length, x: mean(xs), height: mean(hs), sdX: r.length >= 3 ? sd(xs) : null, sdHeight: r.length >= 3 ? sd(hs) : null };
}
/** The release in plain words: how high, how wide of the stumps (as seen from behind the bowler), and how repeatable. */
export function releaseWords(s: ReleaseSummary): string {
  const wide = Math.abs(s.x) < 0.05 ? "over middle stump" : `${Math.round(Math.abs(s.x) * 100)} cm to the ${s.x < 0 ? "left" : "right"} of middle stump`;
  const where = `Let go ${s.height.toFixed(2)} m up, ${wide} (from behind the bowler)`;
  if (s.sdX === null || s.sdHeight === null) return `${where}.`;
  const spread = Math.max(s.sdX, s.sdHeight);
  const how = spread < 0.06 ? "a very repeatable release" : spread < 0.12 ? "a fairly repeatable release" : "a release that moves about";
  return `${where}; ball to ball it moves ${Math.round(s.sdX * 100)} cm across and ${Math.round(s.sdHeight * 100)} cm up and down: ${how}.`;
}

/**
 * The spell as a spreadsheet (CSV): one row a ball, in the order bowled. Distances in metres, speeds in km/h; line and
 * the release are metres from middle stump, negative towards a right-hander's off side (left, from behind the bowler).
 */
/** The day a ball was bowled as the bowler's own calendar has it: YYYY-MM-DD. */
export const localDay = (created: number): string => { const d = new Date(created * 1000), p = (v: number) => String(v).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
/** How a ball moved, for the batter it was bowled to: in the air and off the pitch. */
export interface Movement { air: "in" | "away" | null; pitch: "in" | "away" | null; name: string }
/**
 * The name a coach would give the ball's movement. World x negative is a right-hander's off side, so a ball moving
 * that way goes away from a right-hander and in to a left-hander. Movement counts only when it stands clear of its own
 * doubt; on tracks kept before that was stored, when it is plainly large (8 cm of swing, 1° off the pitch).
 */
export function movement(b: Pick<MapBall, "swing" | "deviation" | "sure">, batter: "right" | "left" = "right"): Movement {
  const way = (v: number): "in" | "away" => ((v < 0) === (batter === "right") ? "away" : "in");
  const swung = b.sure ? b.sure[0] : Math.abs(b.swing) >= 0.08, turned = b.deviation !== null && (b.sure ? b.sure[1] : Math.abs(b.deviation) >= 1);
  const air = swung && b.swing !== 0 ? way(b.swing) : null, pitch = turned && b.deviation ? way(b.deviation) : null;
  const a = air === "in" ? "Inswing" : air === "away" ? "Outswing" : null, p = pitch === "in" ? "in off the pitch" : pitch === "away" ? "away off the pitch" : null;
  return { air, pitch, name: a && p ? `${a}, then ${p}` : a ?? (p ? `Moved ${p}` : "Straight") };
}

/** How many balls moved each way (in the air or off the pitch), for the summary under the map. */
export function movementCount(balls: MapBall[], batter: "right" | "left" = "right"): { n: number; inAir: number; awayAir: number; inPitch: number; awayPitch: number; straight: number } {
  const out = { n: balls.length, inAir: 0, awayAir: 0, inPitch: 0, awayPitch: 0, straight: 0 };
  for (const b of balls) { const m = movement(b, batter); if (m.air === "in") out.inAir++; if (m.air === "away") out.awayAir++; if (m.pitch === "in") out.inPitch++; if (m.pitch === "away") out.awayPitch++; if (!m.air && !m.pitch) out.straight++; }
  return out;
}

export function mapCsv(balls: MapBall[], batter: "right" | "left" = "right"): string {
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const n = (v: number | null | undefined, d = 2) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "");
  const head = ["ball", "delivery", "date", "speed_kmh", "speed_plus_minus", "length_m", "length", "line_m", `line_to_${batter}_hander`, "at_stumps", "height_at_stumps_m", "across_at_stumps_m", "release_height_m", "release_across_m", "swing_m", "off_the_pitch_deg", "checked", "movement"];
  const rows = balls.map((b, i) => [
    String(i + 1), q(b.name ?? ""), localDay(b.created), n(b.kmh, 1), n(b.kmhSigma, 1),
    n(b.length), b.length !== null ? lengthName(b.length) : "", n(b.line), b.line !== null ? LINE_LABEL[lineKey(b.line, batter)] : "",
    b.hitting ?? "", n(b.height), n(b.atX), n(b.release?.[1]), n(b.release?.[0]), n(b.swing), n(b.deviation, 1), b.unchecked ? "no" : "yes", q(movement(b, batter).name),
  ].join(","));
  return [head.join(","), ...rows].join("\r\n") + "\r\n";
}

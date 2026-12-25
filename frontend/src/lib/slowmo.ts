/** Slow motion left at normal speed: a bowler's hand goes up fast before release, and in slow motion it does not. */
export const SLOWMO_TIP = "This looks like slow motion. If it is, set the clip speed and analyse again: until then the landings and timings are not reliable.";
/** Torso lengths a second (real-speed clips: 10 and up), and how much of the last half second must be seen. */
export const SLOW_RISE = 8, SLOW_SEEN_S = 0.35;

/** Fastest rise of the higher wrist in the half second before release, in torso lengths a second (null: none read). */
export function wristRise(kp: number[][][], kc: number[][], br: number, fps: number): { rise: number | null; seen: number } {
  const height = (t: number): number | null => {
    const p = kp[t], q = kc[t];
    if (!p || !q || !(Math.min(q[5], q[6], q[11], q[12]) >= 0.3)) return null;
    const hip = (p[11][1] + p[12][1]) / 2, torso = Math.abs(hip - (p[5][1] + p[6][1]) / 2);
    if (!(torso > 1)) return null;
    const v = [9, 10].filter((j) => q[j] >= 0.3).map((j) => (hip - p[j][1]) / torso).filter(Number.isFinite);
    return v.length ? Math.max(...v) : null;
  };
  const k = Math.max(1, Math.round(0.04 * fps)), from = Math.max(0, Math.round(br - 0.5 * fps));
  let rise: number | null = null, n = 0;
  for (let t = from; t <= br; t++) {
    const a = height(t), b = height(t + k);
    if (a === null) continue;
    n++;
    if (b !== null) rise = Math.max(rise ?? -Infinity, (b - a) * fps / k);
  }
  return { rise, seen: n / fps };
}

/** Does the clip look slowed down though its speed is set to normal? A tip only: nothing measured changes. (2x and 3x mostly pass unnoticed.) */
export function looksSlow(kp: number[][][], kc: number[][], br: number, fps: number, factor: number): boolean {
  if (factor !== 1) return false;
  const { rise, seen } = wristRise(kp, kc, br, fps);
  return rise !== null && rise < SLOW_RISE && seen >= SLOW_SEEN_S;
}

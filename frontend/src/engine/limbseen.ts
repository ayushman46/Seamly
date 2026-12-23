/**
 * Is a limb the pose model drew really in the picture?
 *
 * With an arm hidden behind (or in front of) the body the model still returns an elbow and a wrist, sometimes with
 * confidence, and sometimes out in the open beside the bowler where there is nothing but the nets. Nothing in the
 * model's output says so. The picture does: where a limb is drawn over ground or netting that looks exactly as it
 * does in other frames of the clip, when the bowler was somewhere else, no limb is there.
 *
 * Stage A keeps a dozen whole frames of the clip (grey, reduced) as the background's witnesses, and for every frame
 * the grey picture around the bowler. `backgroundShare` then says, for a limb, what share of the points along it show
 * background. Stage B takes a non-bowling arm whose forearm is mostly background as hidden, and tucks it against the
 * body (`tuckHidden`), marked as an estimate. The bowling arm is left alone: blurred to a streak at release it barely
 * changes the pixels it crosses, and its place is read from the joints as the model gave them.
 */
export type M23 = number[][];   // 2x3: maps pixels of one frame to another

export interface Grey { w: number; h: number; d: Uint8Array; x0: number; y0: number; scale: number; ch?: number }   // a region of a reduced frame (`ch` values a pixel: 1 grey, 3 colour): its offset there, and video pixels -> reduced pixels
export interface Witness { g: Grey; box: number[] | null; frame: number }   // a whole frame, and where the bowler is in it (video pixels)

/**
 * The picture of a region of an RGBA image (already reduced by `scale` from video pixels), kept for the check: in
 * colour, or grey with `colour` false. Grey alone could not tell a thin arm from netting of the same brightness, nor
 * a grey figure from a sandy pitch: real forearms read as up to 0.67 background and empty ones as little as 0.67.
 */
export function greyOf(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, x0 = 0, y0 = 0, scale = 1, colour = LIMB.colour): Grey {
  if (colour) {
    const d = new Uint8Array(w * h * 3);
    for (let i = 0, q = 0; i < d.length; i += 3, q += 4) { d[i] = rgba[q]; d[i + 1] = rgba[q + 1]; d[i + 2] = rgba[q + 2]; }
    return { w, h, d, x0, y0, scale, ch: 3 };
  }
  const d = new Uint8Array(w * h);
  for (let i = 0, q = 0; i < d.length; i++, q += 4) d[i] = (rgba[q] * 77 + rgba[q + 1] * 150 + rgba[q + 2] * 29) >> 8;
  return { w, h, d, x0, y0, scale };
}

/**
 * How unlike a small patch of `cur` around a point (video pixels) is the best-matching patch of `ref` within a few
 * pixels of where the camera's motion puts it: the mean difference in levels (over the three colours when both
 * pictures have them). A hand-held phone drifts by more than the motion estimate knows, and netting or grass changes
 * within a pixel, so the same spot is looked for nearby rather than assumed. NaN where either patch leaves its picture.
 */
export function patchUnlike(cur: Grey, ref: Grey, x: number, y: number, rx: number, ry: number, R = 4, PR = 2): number {
  const cx = Math.round(x * cur.scale) - cur.x0, cy = Math.round(y * cur.scale) - cur.y0;
  const qx = Math.round(rx * ref.scale) - ref.x0, qy = Math.round(ry * ref.scale) - ref.y0;
  if (cx < PR || cy < PR || cx >= cur.w - PR || cy >= cur.h - PR) return NaN;
  if (qx < PR + R || qy < PR + R || qx >= ref.w - PR - R || qy >= ref.h - PR - R) return NaN;
  const ch = cur.ch ?? 1;
  if ((ref.ch ?? 1) !== ch) return NaN;
  const n = (2 * PR + 1) * (2 * PR + 1) * ch, row = (2 * PR + 1) * ch;
  let best = Infinity;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let sum = 0;
    for (let j = -PR; j <= PR && sum < best * n; j++) {
      let a = ((cy + j) * cur.w + cx - PR) * ch, b = ((qy + dy + j) * ref.w + qx + dx - PR) * ch;
      for (let i = 0; i < row; i++) sum += Math.abs(cur.d[a++] - ref.d[b++]);
    }
    if (sum / n < best) best = sum / n;
  }
  return best;
}

/** Cumulative camera motion: H[t] maps frame 0's pixels to frame t's (motions[t] maps frame t-1 to t). */
export function cumulative(motions: number[][][]): number[][][] {
  const H: number[][][] = [[[1, 0, 0], [0, 1, 0]]];
  for (let t = 1; t < motions.length; t++) {
    const m = motions[t] ?? [[1, 0, 0], [0, 1, 0]], p = H[t - 1];
    H.push([
      [m[0][0] * p[0][0] + m[0][1] * p[1][0], m[0][0] * p[0][1] + m[0][1] * p[1][1], m[0][0] * p[0][2] + m[0][1] * p[1][2] + m[0][2]],
      [m[1][0] * p[0][0] + m[1][1] * p[1][0], m[1][0] * p[0][1] + m[1][1] * p[1][1], m[1][0] * p[0][2] + m[1][1] * p[1][2] + m[1][2]],
    ]);
  }
  return H;
}
function invert(m: number[][]): number[][] {
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0] || 1e-9;
  const a = m[1][1] / det, b = -m[0][1] / det, c = -m[1][0] / det, d = m[0][0] / det;
  return [[a, b, -(a * m[0][2] + b * m[1][2])], [c, d, -(c * m[0][2] + d * m[1][2])]];
}
/** Where a point of frame t is in frame r. */
export function mapPoint(H: number[][][], t: number, r: number, x: number, y: number): [number, number] {
  const i = invert(H[t]), x0 = i[0][0] * x + i[0][1] * y + i[0][2], y0 = i[1][0] * x + i[1][1] * y + i[1][2], m = H[r];
  return [m[0][0] * x0 + m[0][1] * y0 + m[0][2], m[1][0] * x0 + m[1][1] * y0 + m[1][2]];
}

/** The check can be switched off (tests of the rest of the pipeline; comparing with and without). */
export const LIMB_ON = { on: true };

export const LIMB = {
  /** A point is background when it is no more unlike the witnesses than this many times what plain background
   *  beside the bowler is in the same frame (and never under `floor` grey levels, of 255). */
  times: 1.8, floor: 7, cap: 14, ringAt: 0.5,
  /** The picture is kept in colour; a point's reading is this quantile over its witnesses; a witness is refused where the point is on the bowler's skeleton there (within `skel` trunk lengths of a bone, `head` of the head's line), not anywhere in his box. */
  colour: true, at: 0.25, skeleton: true, skel: 0.3, head: 0.5,
  /** A limb ending within this share of the picture's width of its left or right edge is not measured. */
  edge: 0.03,
  /** A limb with this share of its points on background is not there. */
  gone: 0.75,
  /** How far outside the bowler's box in a witness frame a point has to be for that frame to witness it (share of the box's size). */
  pad: 0.12,
  /** The shortest stretch of frames on background that counts (seconds). */
  minS: 0.03,
  /** The longest hidden stretch carried across from the frames either side of it (seconds, from the frame before to the frame after); longer is tucked. */
  across: 0.25,
};

/** The bones a bowler covers in a picture, and how far past its end each is run on (the hand past the wrist, the foot past the ankle). */
const BONES: [number, number, number][] = [[5, 6, 0], [11, 12, 0], [5, 11, 0], [6, 12, 0], [5, 12, 0], [6, 11, 0], [5, 7, 0], [7, 9, 0.4], [6, 8, 0], [8, 10, 0.4], [11, 13, 0], [13, 15, 0.3], [12, 14, 0], [14, 16, 0.3]];
function segDist(px: number, py: number, a: number[], b: number[], ext = 0): number {
  const bx = b[0] + ext * (b[0] - a[0]), by = b[1] + ext * (b[1] - a[1]);
  const dx = bx - a[0], dy = by - a[1], L = dx * dx + dy * dy || 1e-9, u = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L));
  return Math.hypot(px - a[0] - u * dx, py - a[1] - u * dy);
}
/** Is a point (video pixels) on the bowler as these joints draw him: within `skel` trunk lengths of a bone, or `head` of the line from the shoulders through the nose? */
export function onSkeleton(p: number[][], x: number, y: number, scale: number): boolean {
  const tl = Math.hypot((p[5][0] + p[6][0] - p[11][0] - p[12][0]) / 2, (p[5][1] + p[6][1] - p[11][1] - p[12][1]) / 2), r = Math.max(LIMB.skel * tl, 6 / scale);
  for (const [a, b, e] of BONES) if (segDist(x, y, p[a], p[b], e) < r) return true;
  return segDist(x, y, [(p[5][0] + p[6][0]) / 2, (p[5][1] + p[6][1]) / 2], p[0], 0.6) < LIMB.head * tl;
}

/**
 * How unlike the witnesses a point of frame t is, over the frames where the bowler is elsewhere: the lower quartile
 * (`LIMB.at`; one frame in four agreeing that this is the ground is enough: a shadow, a passer-by or a drifting
 * camera spoils many witnesses of true background, and nothing makes an arm look like the ground in any). NaN with
 * under three. The bowler is elsewhere in a witness frame when the point is off his skeleton there (`joints`: each
 * frame's joints, smoothed and as read), which lets an arm held out to the side be witnessed by frames where the arm
 * was somewhere else; without joints, when it is outside his box.
 */
function unlikeAt(cur: Grey, t: number, witnesses: Witness[], H: number[][][], x: number, y: number, joints: number[][][][] | null = null): number {
  const ds: number[] = [];
  for (const w of witnesses) {
    if (w.frame === t) continue;
    const [rx, ry] = mapPoint(H, t, w.frame, x, y);
    const js = joints ? joints.map((k) => k[w.frame]).filter(Boolean) : [];
    if (js.length) { if (js.some((p) => onSkeleton(p, rx, ry, w.g.scale))) continue; }
    else if (w.box) {
      const px = LIMB.pad * (w.box[2] - w.box[0]) + 4, py = LIMB.pad * (w.box[3] - w.box[1]) + 4;
      if (rx > w.box[0] - px && rx < w.box[2] + px && ry > w.box[1] - py && ry < w.box[3] + py) continue;   // the bowler is there in that frame
    }
    const v = patchUnlike(cur, w.g, x, y, rx, ry);
    if (Number.isFinite(v)) ds.push(v);
  }
  if (ds.length < 3) return NaN;
  ds.sort((p, q) => p - q);
  return ds[Math.floor(ds.length * LIMB.at)];
}

/**
 * What plain background reads in frame t: points on a ring just outside the bowler's box (so: the same light, blur
 * and compression as the limb in question): their middle value (the bowler's shadow and people standing by are in
 * the ring too, and read as anything but background).
 */
export function backgroundLevel(cur: Grey, t: number, witnesses: Witness[], H: number[][][], box: number[], joints: number[][][][] | null = null): number {
  const bw = box[2] - box[0], bh = box[3] - box[1], vs: number[] = [];
  for (let k = 0; k < 28; k++) {
    const side = k % 4, f = (Math.floor(k / 4) + 0.5) / 7;
    const x = side === 0 ? box[0] - 0.3 * bw : side === 1 ? box[2] + 0.3 * bw : box[0] + f * bw, y = side === 2 ? box[1] - 0.2 * bh : side === 3 ? box[3] + 0.12 * bh : box[1] + f * bh;
    const v = unlikeAt(cur, t, witnesses, H, x, y, joints);
    if (Number.isFinite(v)) vs.push(v);
  }
  if (vs.length < 8) return NaN;
  vs.sort((p, q) => p - q);
  return vs[Math.floor(vs.length * LIMB.ringAt)];
}

/**
 * The share of points along a to b (video pixels, frame t; from `from` of the way along) that show background:
 * each is compared with the same spot in the witness frames where the bowler is elsewhere, and is background when it
 * is no more unlike them than `level` allows. -1 when fewer than four points could be witnessed (the limb is over the
 * bowler's own path, or off the picture).
 */
export function backgroundShare(cur: Grey, t: number, witnesses: Witness[], H: number[][][], a: number[], b: number[], level: number, from = 0, n = 9, joints: number[][][][] | null = null): number {
  let seen = 0, bg = 0;
  for (let k = 0; k < n; k++) {
    const u = from + ((1 - from) * (k + 0.5)) / n, x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u;
    const v = unlikeAt(cur, t, witnesses, H, x, y, joints);
    if (!Number.isFinite(v)) continue;
    seen++;
    if (v <= level) bg++;
  }
  return seen >= 4 ? bg / seen : -1;
}

/**
 * Background shares for both arms in every frame: [left upper arm, left forearm, right upper arm, right forearm]
 * (the upper arm from a third of the way down it: nearer the shoulder it lies over the body).
 */
export function armsOnBackground(kp: number[][][], crops: (Grey | null)[], witnesses: Witness[], motions: number[][][], boxes: (number[] | null)[], raw: number[][][] | null = null, width = 0): number[][] {
  const H = cumulative(motions), joints = LIMB.skeleton ? (raw ? [kp, raw] : [kp]) : null;
  return kp.map((p, t) => {
    const c = crops[t], box = boxes[t];
    if (!c || !box || !box.every(Number.isFinite)) return [-1, -1, -1, -1];
    const base = backgroundLevel(c, t, witnesses, H, box, joints);
    if (!Number.isFinite(base)) return [-1, -1, -1, -1];
    // (background too unlike itself to tell a limb from it, moving leaves or a crowd, measures nothing)
    if (base > LIMB.cap) return [-1, -1, -1, -1];
    const level = Math.max(LIMB.floor, LIMB.times * base);
    const r = (v: number) => (v < 0 ? -1 : Math.round(v * 100) / 100);
    // (a limb that ends at the side of the picture, `width` video pixels wide: the bowler is cut off there and the joints are guesses)
    const m = LIMB.edge * width, share = (a: number[], b: number[], from: number) => (width > 0 && [a, b].some((q) => q[0] < m || q[0] > width - m) ? -1 : r(backgroundShare(c, t, witnesses, H, a, b, level, from, 9, joints)));
    return [share(p[5], p[7], 0.35), share(p[7], p[9], 0.1), share(p[6], p[8], 0.35), share(p[8], p[10], 0.1)];
  });
}

/**
 * The frames where the picture says an arm is not where it was drawn: its forearm is on background. `shares`:
 * armsOnBackground's rows; `arm`: 0 left, 1 right. A hidden stretch shorter than 0.03 s between seen ones (one frame at 50
 * a second and over) is noise and is left; at 0.05 s two frames truly on open grass at 60 a second were dropped.
 */
export function hiddenByPicture(kp: number[][][], shares: number[][], arm: 0 | 1, fps: number): boolean[] {
  const T = kp.length, cf = arm === 0 ? 1 : 3;
  const hid = shares.map((s) => !!s && s[cf] >= LIMB.gone);
  const min = Math.max(1, Math.ceil(LIMB.minS * fps - 1e-9));
  for (let t = 0; t < T;) {   // short runs are dropped
    if (!hid[t]) { t++; continue; }
    let b = t; while (b < T && hid[b]) b++;
    if (b - t < min) for (let q = t; q < b; q++) hid[q] = false;
    t = b;
  }
  return hid.map((h, t) => h && !!kp[t]);
}

/**
 * Tuck an arm against the body in the frames of `hid`: the hand is put by the hip on its own side, and the elbow too
 * where `upperGone` (the upper arm is on background as well; otherwise the elbow stays and the forearm hangs from it
 * towards the hip, no longer than `maxFore` when the clip's forearm is known: bent over at the waist the hip is far from
 * the elbow). Eased in and out over the frames either side, so the arm does not jump.
 */
function tuckFrames(kp: number[][][], hid: boolean[], upperGone: (t: number) => boolean, arm: 0 | 1, fps: number, maxFore = Infinity): void {
  const T = kp.length, [sh, el, wr, hip] = arm === 0 ? [5, 7, 9, 11] : [6, 8, 10, 12];
  const target = kp.map((p, t) => {
    if (!hid[t]) return null;
    const S = p[sh], Hp = p[hip], gone = upperGone(t);
    const E = gone ? [S[0] + 0.55 * (Hp[0] - S[0]), S[1] + 0.55 * (Hp[1] - S[1])] : [p[el][0], p[el][1]];
    const fore = Math.hypot(p[wr][0] - p[el][0], p[wr][1] - p[el][1]), dx = Hp[0] - E[0], dy = Hp[1] - E[1], d = Math.hypot(dx, dy) || 1;
    const len = Math.min(gone ? d : Math.min(Math.max(fore, 0.5 * d), d), maxFore);
    return { E, W: [E[0] + (dx / d) * len, E[1] + (dy / d) * len] };
  });
  const ease = Math.max(1, Math.round(0.07 * fps));
  for (let t = 0; t < T; t++) {
    const g = target[t];
    if (!g) continue;
    let near = ease + 1;
    for (let q = 1; q <= ease; q++) if (t - q < 0 || !hid[t - q] || t + q >= T || !hid[t + q]) { near = q; break; }
    const w = Math.min(1, near / (ease + 1) + 0.5);
    for (const [j, G] of [[el, g.E], [wr, g.W]] as const) kp[t][j] = [kp[t][j][0] + w * (G[0] - kp[t][j][0]), kp[t][j][1] + w * (G[1] - kp[t][j][1]), ...kp[t][j].slice(2)];
  }
}

/**
 * Tuck an arm the picture says is not where it was drawn (hiddenByPicture, then the tuck). Returns which frames
 * were changed.
 */
export function tuckHidden(kp: number[][][], shares: number[][], arm: 0 | 1, fps: number): boolean[] {
  const cu = arm === 0 ? 0 : 2, hid = hiddenByPicture(kp, shares, arm, fps);
  tuckFrames(kp, hid, (t) => shares[t][cu] >= LIMB.gone, arm, fps);
  return hid;
}

/**
 * Put a non-bowling arm that is not where it was drawn (frames `hid`: by the picture, or by pose2d.armImplausible)
 * where it most likely is. A short stretch with the arm believed on both sides of it is carried across: elbow and
 * wrist keep their place on the body (measured along and across the line from shoulder to hip on the arm's own
 * side, so the arm leans and turns with the trunk) and move evenly from where they were to where they are next. On
 * frames where the arm could be seen that lands the wrist 0.29 trunk lengths from the real one (median of 65),
 * against 0.65 for the tuck. A stretch longer than `across` seconds, open at an end of the clip, or with a frame beside
 * it that is itself in `doubt` (the arm there is no better known), is tucked.
 * Returns per frame: 0 untouched, 1 carried across, 2 tucked.
 */
export function placeHidden(kp: number[][][], hid: boolean[], upperGone: (t: number) => boolean, arm: 0 | 1, fps: number, doubt: boolean[] | null = null, maxFore = Infinity): number[] {
  const T = kp.length, [sh, el, wr, hip] = arm === 0 ? [5, 7, 9, 11] : [6, 8, 10, 12], how = new Array<number>(T).fill(0);
  // a joint in its frame's own body measure: along shoulder -> hip, and across it; and back
  const rel = (t: number, j: number): number[] | null => {
    const S = kp[t][sh], ux = kp[t][hip][0] - S[0], uy = kp[t][hip][1] - S[1], n = ux * ux + uy * uy;
    if (!(n > 1)) return null;
    const px = kp[t][j][0] - S[0], py = kp[t][j][1] - S[1];
    return [(px * ux + py * uy) / n, (py * ux - px * uy) / n];
  };
  const put = (t: number, r: number[]): number[] => {
    const S = kp[t][sh], ux = kp[t][hip][0] - S[0], uy = kp[t][hip][1] - S[1];
    return [S[0] + r[0] * ux - r[1] * uy, S[1] + r[0] * uy + r[1] * ux];
  };
  const tuck = new Array<boolean>(T).fill(false);
  for (let t = 0; t < T;) {
    if (!hid[t]) { t++; continue; }
    let b = t; while (b < T && hid[b]) b++;
    const a = t - 1;
    const ends = a >= 0 && b < T && !doubt?.[a] && !doubt?.[b] && b - a <= Math.max(2, Math.round(LIMB.across * fps)) ? [el, wr].map((j) => [rel(a, j), rel(b, j)]) : null;
    if (ends && ends.every((e) => e[0] && e[1]) && Array.from({ length: b - t }, (_, q) => rel(t + q, el)).every(Boolean)) {
      for (let q = t; q < b; q++) {
        const u = (q - a) / (b - a);
        [el, wr].forEach((j, k) => { const [ra, rb] = ends[k] as number[][], xy = put(q, [ra[0] + (rb[0] - ra[0]) * u, ra[1] + (rb[1] - ra[1]) * u]); kp[q][j] = [xy[0], xy[1], ...kp[q][j].slice(2)]; });
        how[q] = 1;
      }
    } else for (let q = t; q < b; q++) { tuck[q] = true; how[q] = 2; }
    t = b;
  }
  if (tuck.some(Boolean)) tuckFrames(kp, tuck, upperGone, arm, fps, maxFore);
  return how;
}

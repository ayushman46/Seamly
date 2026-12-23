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

export interface Grey { w: number; h: number; d: Uint8Array; x0: number; y0: number; scale: number }   // a region of a reduced grey frame: its offset there, and video pixels -> reduced pixels
export interface Witness { g: Grey; box: number[] | null; frame: number }   // a whole frame, and where the bowler is in it (video pixels)

/** Grey picture of a region of an RGBA image (already reduced by `scale` from video pixels). */
export function greyOf(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, x0 = 0, y0 = 0, scale = 1): Grey {
  const d = new Uint8Array(w * h);
  for (let i = 0, q = 0; i < d.length; i++, q += 4) d[i] = (rgba[q] * 77 + rgba[q + 1] * 150 + rgba[q + 2] * 29) >> 8;
  return { w, h, d, x0, y0, scale };
}

/**
 * How unlike a small patch of `cur` around a point (video pixels) is the best-matching patch of `ref` within a few
 * pixels of where the camera's motion puts it: the mean difference in grey levels. A hand-held phone drifts by more
 * than the motion estimate knows, and netting or grass changes within a pixel, so the same spot is looked for nearby
 * rather than assumed. NaN where either patch leaves its picture.
 */
export function patchUnlike(cur: Grey, ref: Grey, x: number, y: number, rx: number, ry: number, R = 4, PR = 2): number {
  const cx = Math.round(x * cur.scale) - cur.x0, cy = Math.round(y * cur.scale) - cur.y0;
  const qx = Math.round(rx * ref.scale) - ref.x0, qy = Math.round(ry * ref.scale) - ref.y0;
  if (cx < PR || cy < PR || cx >= cur.w - PR || cy >= cur.h - PR) return NaN;
  if (qx < PR + R || qy < PR + R || qx >= ref.w - PR - R || qy >= ref.h - PR - R) return NaN;
  const n = (2 * PR + 1) * (2 * PR + 1);
  let best = Infinity;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let sum = 0;
    for (let j = -PR; j <= PR && sum < best * n; j++) {
      const a = (cy + j) * cur.w + cx, b = (qy + dy + j) * ref.w + qx + dx;
      for (let i = -PR; i <= PR; i++) sum += Math.abs(cur.d[a + i] - ref.d[b + i]);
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
  /** A limb with this share of its points on background is not there. */
  gone: 0.75,
  /** How far outside the bowler's box in a witness frame a point has to be for that frame to witness it (share of the box's size). */
  pad: 0.12,
};

/** How unlike the witnesses a point of frame t is: the middle value over the frames where the bowler is elsewhere; NaN with under three. */
function unlikeAt(cur: Grey, t: number, witnesses: Witness[], H: number[][][], x: number, y: number): number {
  const ds: number[] = [];
  for (const w of witnesses) {
    if (w.frame === t) continue;
    const [rx, ry] = mapPoint(H, t, w.frame, x, y);
    if (w.box) {
      const px = LIMB.pad * (w.box[2] - w.box[0]) + 4, py = LIMB.pad * (w.box[3] - w.box[1]) + 4;
      if (rx > w.box[0] - px && rx < w.box[2] + px && ry > w.box[1] - py && ry < w.box[3] + py) continue;   // the bowler is there in that frame
    }
    const v = patchUnlike(cur, w.g, x, y, rx, ry);
    if (Number.isFinite(v)) ds.push(v);
  }
  if (ds.length < 3) return NaN;
  ds.sort((p, q) => p - q);
  return ds[ds.length >> 1];
}

/**
 * What plain background reads in frame t: points on a ring just outside the bowler's box (so: the same light, blur
 * and compression as the limb in question): their middle value (the bowler's shadow and people standing by are in
 * the ring too, and read as anything but background).
 */
export function backgroundLevel(cur: Grey, t: number, witnesses: Witness[], H: number[][][], box: number[]): number {
  const bw = box[2] - box[0], bh = box[3] - box[1], vs: number[] = [];
  for (let k = 0; k < 28; k++) {
    const side = k % 4, f = (Math.floor(k / 4) + 0.5) / 7;
    const x = side === 0 ? box[0] - 0.3 * bw : side === 1 ? box[2] + 0.3 * bw : box[0] + f * bw, y = side === 2 ? box[1] - 0.2 * bh : side === 3 ? box[3] + 0.12 * bh : box[1] + f * bh;
    const v = unlikeAt(cur, t, witnesses, H, x, y);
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
export function backgroundShare(cur: Grey, t: number, witnesses: Witness[], H: number[][][], a: number[], b: number[], level: number, from = 0, n = 9): number {
  let seen = 0, bg = 0;
  for (let k = 0; k < n; k++) {
    const u = from + ((1 - from) * (k + 0.5)) / n, x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u;
    const v = unlikeAt(cur, t, witnesses, H, x, y);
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
export function armsOnBackground(kp: number[][][], crops: (Grey | null)[], witnesses: Witness[], motions: number[][][], boxes: (number[] | null)[]): number[][] {
  const H = cumulative(motions);
  return kp.map((p, t) => {
    const c = crops[t], box = boxes[t];
    if (!c || !box || !box.every(Number.isFinite)) return [-1, -1, -1, -1];
    const base = backgroundLevel(c, t, witnesses, H, box);
    if (!Number.isFinite(base)) return [-1, -1, -1, -1];
    // (background too unlike itself to tell a limb from it, moving leaves or a crowd, measures nothing)
    if (base > LIMB.cap) return [-1, -1, -1, -1];
    const level = Math.max(LIMB.floor, LIMB.times * base);
    const r = (v: number) => (v < 0 ? -1 : Math.round(v * 100) / 100);
    return [r(backgroundShare(c, t, witnesses, H, p[5], p[7], level, 0.35)), r(backgroundShare(c, t, witnesses, H, p[7], p[9], level, 0.1)),
      r(backgroundShare(c, t, witnesses, H, p[6], p[8], level, 0.35)), r(backgroundShare(c, t, witnesses, H, p[8], p[10], level, 0.1))];
  });
}

/**
 * Tuck an arm the picture says is not where it was drawn. `shares`: armsOnBackground's rows; `arm`: 0 left, 1 right.
 * Where the forearm is on background the hand is put by the hip on its own side, and the elbow too when the upper
 * arm is on background as well (otherwise the elbow stays and the forearm hangs from it towards the hip). A hidden
 * stretch shorter than 0.05 s between seen ones is noise and is left. Returns which frames were changed.
 */
export function tuckHidden(kp: number[][][], shares: number[][], arm: 0 | 1, fps: number): boolean[] {
  const T = kp.length, [sh, el, wr, hip] = arm === 0 ? [5, 7, 9, 11] : [6, 8, 10, 12], cu = arm === 0 ? 0 : 2, cf = cu + 1;
  let hid = shares.map((s) => !!s && s[cf] >= LIMB.gone);
  const min = Math.max(1, Math.round(0.05 * fps));
  for (let t = 0; t < T;) {   // short runs are dropped
    if (!hid[t]) { t++; continue; }
    let b = t; while (b < T && hid[b]) b++;
    if (b - t < min) for (let q = t; q < b; q++) hid[q] = false;
    t = b;
  }
  hid = hid.map((h, t) => h && !!kp[t]);
  const target = kp.map((p, t) => {
    if (!hid[t]) return null;
    const S = p[sh], Hp = p[hip], upperGone = shares[t][cu] >= LIMB.gone;
    const E = upperGone ? [S[0] + 0.55 * (Hp[0] - S[0]), S[1] + 0.55 * (Hp[1] - S[1])] : [p[el][0], p[el][1]];
    const fore = Math.hypot(p[wr][0] - p[el][0], p[wr][1] - p[el][1]), dx = Hp[0] - E[0], dy = Hp[1] - E[1], d = Math.hypot(dx, dy) || 1;
    const len = upperGone ? d : Math.min(Math.max(fore, 0.5 * d), d);
    return { E, W: [E[0] + (dx / d) * len, E[1] + (dy / d) * len] };
  });
  // eased in and out over the frames either side, so the arm does not jump
  const ease = Math.max(1, Math.round(0.07 * fps));
  for (let t = 0; t < T; t++) {
    const g = target[t];
    if (!g) continue;
    let near = ease + 1;
    for (let q = 1; q <= ease; q++) if (t - q < 0 || !hid[t - q] || t + q >= T || !hid[t + q]) { near = q; break; }
    const w = Math.min(1, near / (ease + 1) + 0.5);
    for (const [j, G] of [[el, g.E], [wr, g.W]] as const) kp[t][j] = [kp[t][j][0] + w * (G[0] - kp[t][j][0]), kp[t][j][1] + w * (G[1] - kp[t][j][1]), ...kp[t][j].slice(2)];
  }
  return hid;
}

import { describe, expect, it } from "vitest";
import { IDENTITY, track } from "../src/engine/tracking";
import type { FrameDets } from "../src/engine/tracking";
function person(x: number, c: number, y0 = 100, y1 = 400, w = 100, far = false) {
  const box = [x, y0, x + w, y1];
  const kps = Array.from({ length: 17 }, (_, j) => far ? [x + 2000, 3000 + j] : [x + 20 + 10 * (j % 7), 110 + 17 * j]);
  const app = new Array(96).fill(0); app[c] = 1; app[48 + c] = 1;
  return { box, kps, kcs: new Array(17).fill(0.9), app };
}
function frame(f: number, people: ReturnType<typeof person>[]): FrameDets {
  return { frame: f, boxes: people.map((p) => p.box), confs: people.map(() => 0.9), kps: people.map((p) => p.kps),
    kcs: people.map((p) => p.kcs), appearance: people.map((p) => p.app), motion: IDENTITY };
}
describe("swap", () => {
  it("bowler A keeps own detection", () => {
    const B = person(250, 5, 100, 260, 60, true);
    const frames = [frame(0, [person(100, 0), B]), frame(1, [person(100, 0), B]),
      frame(2, [person(130, 0), person(190, 0)]), frame(3, [person(130, 0), person(190, 0)])];
    const dets = track(frames, 30);
    const idAt = (f: number, x: number) => dets.find((d) => d.frame === f && d.box[0] === x)!.track;
    console.log(dets.map((d) => [d.frame, d.box[0], d.track].join(":")).join(" "));
    expect(idAt(2, 130)).toBe(idAt(0, 100));
  });
});

/** The tracker's assignment of people to tracks (engine/tracking.ts), on made-up boxes. */
import { describe, expect, it } from "vitest";
import { IDENTITY, track } from "../src/engine/tracking";
import type { FrameDets } from "../src/engine/tracking";

/** A person 100 wide and 300 tall with its left edge at x, in clothes of colour `c` (one histogram bin). */
function person(x: number, c: number) {
  const box = [x, 100, x + 100, 400];
  const kps = Array.from({ length: 17 }, (_, j) => [x + 20 + 10 * (j % 7), 110 + 17 * j]);
  const app = new Array(96).fill(0);
  app[c] = 1; app[48 + c] = 1;
  return { box, kps, kcs: new Array(17).fill(0.9), app };
}
function frame(f: number, people: ReturnType<typeof person>[]): FrameDets {
  return { frame: f, boxes: people.map((p) => p.box), confs: people.map(() => 0.9), kps: people.map((p) => p.kps),
    kcs: people.map((p) => p.kcs), appearance: people.map((p) => p.app), motion: IDENTITY };
}

describe("tracker: a pair that is not allowed costs no more than leaving both unmatched", () => {
  // The bowler stands still at x=100. A neighbour at x=0 goes out of sight and a stranger appears at x=250, too far
  // from the neighbour to be him. Pairing the neighbour with the stranger is forbidden; when that cost a million the
  // assignment gave the bowler's own detection to the neighbour and the stranger to the bowler, both pairs were then
  // refused as too unlike, and the bowler started a new track with his own detection in front of him.
  const frames = [
    frame(0, [person(0, 1), person(100, 0)]),
    frame(1, [person(0, 1), person(100, 0)]),
    frame(2, [person(100, 0), person(250, 2)]),
    frame(3, [person(100, 0), person(250, 2)]),
  ];
  const dets = track(frames, 30);
  const idAt = (f: number, x: number) => dets.find((d) => d.frame === f && d.box[0] === x)!.track;

  it("keeps the bowler's track when someone else's pair is forbidden", () => {
    const bowler = idAt(0, 100);
    expect(idAt(1, 100)).toBe(bowler);
    expect(idAt(2, 100)).toBe(bowler);
    expect(idAt(3, 100)).toBe(bowler);
  });

  it("still never accepts the forbidden pair, nor a pair that is too unlike", () => {
    const neighbour = idAt(0, 0), bowler = idAt(0, 100), stranger = idAt(2, 250);
    expect(stranger).not.toBe(neighbour);
    expect(stranger).not.toBe(bowler);
    expect(idAt(3, 250)).toBe(stranger);
    expect(dets.filter((d) => d.track === neighbour).map((d) => d.frame)).toEqual([0, 1]);
  });
});

/** A delivery picked from an older analysis's list is found again in today's (engine/common findPick, engine/bowler withPick). */
import { expect, it } from "vitest";
import { findPick, optionsFrom } from "../src/engine/common";
import { withPick, type TrackScore } from "../src/engine/bowler";

const who = (track: number, peak: number, shot = 0) => ({ track, shot, sweep: { peak_frame: peak } }) as unknown as TrackScore;
const pick = (track: number, peak: number, shot = 0) => ({ track, shot, peak });
const A = who(1, 100), B = who(2, 300), C = who(3, 500);

it("follows the person, not the place in the list", () => {
  // the list the user saw was A, B, C; today's rules leave A out, so the second in it is C
  expect(withPick([B, C], [A, B, C], pick(2, 300), 30)).toEqual([[B, C], 0]);
  expect(withPick([B, C], [A, B, C], pick(3, 500), 30)).toEqual([[B, C], 1]);
  // one no longer offered can still be analysed when asked for by name
  expect(withPick([B, C], [A, B, C], pick(1, 100), 30)).toEqual([[B, C, A], 2]);
  // and somebody bowling at another time, or in another scene, is never taken instead
  expect(withPick([B, C], [A, B, C], pick(1, 400), 30)).toBeNull();
  expect(withPick([B, C], [A, B, C], pick(2, 300, 1), 30)).toBeNull();
});
it("two people swinging at one moment are told apart by their track; a renumbered one is found by the moment", () => {
  const bat = who(7, 303);
  expect(withPick([bat], [bat, B], pick(2, 300), 30)).toEqual([[bat, B], 1]);
  expect(findPick([{ shot: 0, track: 9, peak: 302 }], pick(2, 300), 30)).toBe(0);
});
it("is carried in the options, and only when whole", () => {
  expect(optionsFrom({ candidate: 1, pick: pick(2, 300) }).pick).toEqual(pick(2, 300));
  expect("pick" in optionsFrom({ candidate: 1 })).toBe(false);
  expect("pick" in optionsFrom({ pick: { shot: 0, track: 1 } as never })).toBe(false);
});

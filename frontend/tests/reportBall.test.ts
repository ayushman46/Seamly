import { describe, expect, it } from "vitest";
import { ballRows } from "../src/lib/reportBall";
import type { TrackRecord } from "../src/lib/tracker";
import type { OnPitchRecord } from "../src/lib/onpitch";

describe("the ball and the pitch in the report", () => {
  it("is empty with nothing measured", () => { expect(ballRows(null, null)).toEqual([]); });
  it("states the tracked ball in plain words", () => {
    const t = { kmh: 130.94, kmhSigma: 3.91, length: 6.85, line: -0.21, height: 0.63, atX: -0.02, hitting: "hitting", unchecked: true } as unknown as TrackRecord;
    const r = ballRows(t, null);
    expect(r.map((x) => x.value)).toEqual(["131 km/h ± 3.9", "6.8 m from the batter's stumps", "21 cm to the left of middle stump", "63 cm up, on middle stump"]);
    expect(r[0].note).toContain("not checked");
    expect(r[1].note).toBe("good length");
    expect(r[3].note).toBe("would have hit the stumps");
  });
  it("says a checked ball needs tracking again once the arm or the release was changed", () => {
    const t = { kmh: 128, kmhSigma: 4, unchecked: true, recheck: true } as unknown as TrackRecord;
    const note = ballRows(t, null)[0].note;
    expect(note).toContain("changed since this was checked");
    expect(note).toContain("track the ball again");
    expect(note).not.toContain("no help");
  });
  it("states what was measured on the pitch", () => {
    const o = { release: [-0.43, 1.91, -1.0], releaseSigma: [0.06, 0.04], stride: [1.45, 0.1], popping: [-0.05, 0.08] } as unknown as OnPitchRecord;
    expect(ballRows(null, o).map((x) => x.value)).toEqual(["1.91 m high ± 4 cm, 43 cm left of middle stump", "1.45 m heel to heel ± 10 cm", "5 cm over the popping crease ± 8 cm"]);
  });
});

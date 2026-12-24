import { describe as describeG, expect as expectG, it as itG } from "vitest";
import { droppedFrames } from "../src/engine/metrics";

describeG("frames the video skipped", () => {
  const even = Array.from({ length: 60 }, (_, i) => i / 30);
  itG("is not reported on evenly timed video", () => {
    expectG(droppedFrames(even, 10, 40)).toBe(false);
    expectG(droppedFrames([0, 0.033], 0, 1)).toBe(false);
  });
  itG("is reported when a step inside the span is 1.5 usual steps or more, and only there", () => {
    const gap = even.map((t, i) => (i >= 25 ? t + 1 / 30 : t));
    expectG(droppedFrames(gap, 10, 40)).toBe(true);
    expectG(droppedFrames(gap, 0, 24)).toBe(false);
    expectG(droppedFrames(gap, 25, 59)).toBe(false);
    // ordinary jitter of a phone's clock is not a skipped frame
    expectG(droppedFrames(even.map((t, i) => t + (i % 2 ? 0.004 : -0.004)), 0, 59)).toBe(false);
  });
});

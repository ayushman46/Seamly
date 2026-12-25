// The ball and the pitch for the printed report: what was measured on this delivery beyond the body, as plain rows.
import type { TrackRecord } from "./tracker";
import type { OnPitchRecord } from "./onpitch";
import { lengthName } from "./flight";
import { ON_STUMPS, movement } from "./pitchmap";

export interface BallRow { label: string; value: string; note: string }

const cm = (m: number) => `${Math.round(Math.abs(m) * 100)} cm`;

export function ballRows(track: TrackRecord | null | undefined, onpitch: OnPitchRecord | null | undefined): BallRow[] {
  const rows: BallRow[] = [];
  if (track) {
    const how = track.recheck ? "the arm or the release was changed since this was checked: track the ball again" : track.unchecked ? "tracked with no help, not checked by eye" : "the ball followed frame by frame from the video";
    rows.push({ label: "Ball speed out of the hand", value: `${Math.round(track.kmh)} km/h ± ${track.kmhSigma.toFixed(1)}`, note: how });
    if (typeof track.length === "number") rows.push({ label: "Pitched", value: `${track.length.toFixed(1)} m from the batter's stumps`, note: lengthName(track.length).toLowerCase() });
    if (typeof track.line === "number") rows.push({ label: "Line where it pitched", value: Math.abs(track.line) <= ON_STUMPS ? "on the stumps" : `${cm(track.line)} to the ${track.line < 0 ? "left" : "right"} of middle stump`, note: "as the bowler sees it" });
    if (typeof track.swing === "number") rows.push({ label: "Movement", value: movement(track).name, note: "to a right-hander; in the air and off the pitch, counted only when clear of its own doubt" });
    if (typeof track.height === "number") rows.push({ label: "At the batter's stumps", value: `${cm(track.height)} up${typeof track.atX === "number" ? `, ${Math.abs(track.atX) < 0.03 ? "on middle stump" : `${cm(track.atX)} ${track.atX < 0 ? "left" : "right"} of middle`}` : ""}`,
      note: track.hitting === "hitting" ? "would have hit the stumps" : track.hitting === "missing" ? "would have missed the stumps" : track.hitting === "close" ? "too close to the stumps to call" : "" });
  }
  if (onpitch) {
    const note = "measured on the pitch, the stumps and creases as the ruler";
    if (onpitch.release) rows.push({ label: "Release point", value: `${onpitch.release[1].toFixed(2)} m high${onpitch.releaseSigma ? ` ± ${Math.round(onpitch.releaseSigma[1] * 100)} cm` : ""}, ${Math.abs(onpitch.release[0]) < 0.03 ? "over middle stump" : `${cm(onpitch.release[0])} ${onpitch.release[0] < 0 ? "left" : "right"} of middle stump`}`, note });
    if (onpitch.stride) rows.push({ label: "Delivery stride", value: `${onpitch.stride[0].toFixed(2)} m heel to heel ± ${Math.round(onpitch.stride[1] * 100)} cm`, note });
    if (onpitch.popping) rows.push({ label: "Front heel", value: `${cm(onpitch.popping[0])} ${onpitch.popping[0] >= 0 ? "behind" : "over"} the popping crease ± ${Math.round(onpitch.popping[1] * 100)} cm`, note });
  }
  return rows;
}

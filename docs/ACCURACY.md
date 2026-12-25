# How accurate is Seamly? (tested 2026-10-26)

Everything here can be re-run: `backend/tools/accuracy_bench.py` renders the synthetic clips and scores any engine's
results, and `frontend/tests/pace_sim.test.ts` checks ball speed against simulated deliveries.

## The short answer

| What Seamly reports | How close it gets (side-on unless stated) | Trust it for |
|---|---|---|
| Ball release frame | Synthetic: 2 ms mean (worst 17 ms). Real clips: within one frame of the frame picked by eye on 22 of 23 (§9h) | Timing and anchoring every other measurement |
| Foot contacts | 15–16 ms mean (worst 33 ms, one frame at 30 fps) | Stride timings |
| Front knee at landing | 7.6° mean (worst 9.0°), read too straight on the rendered figure (§9v) | Braced vs bent; not differences under ~10° |
| Front knee at release | 8.9° mean (worst 14.1°), read too straight (§9v) | Braced vs bent; not differences under ~10° |
| Trunk lean at release / trunk flexion | 4.3° / 1.4° mean (worst 6.9° / 3.2°) | Yes |
| Side-bend at release (from behind) | 2.6° mean (worst 5.9°), when the view is read correctly | Yes, but see the front/back caveat |
| Stride length | 2.5 points of height mean (worst 7.7) | Yes |
| Release height | Side-on 2.5 points of height mean (worst 4.1); from behind 8.9 (worst 12.8) (§9v) | Side-on yes; from behind a rough guide (in metres on the pitch, §9l) |
| Back knee at back-foot contact | 1.8° mean (worst 5.7°) | Yes |
| 3D skeleton | 105 mm per joint (PA-MPJPE) side-on, 238 mm from behind | Visualisation, not measurement |
| 3D body mesh | 9–12 cm mean surface error side-on, 20–28 cm from behind | Visualisation, not measurement |
| Ball speed | Median 3–6 km/h, 95% within 8–20 km/h depending on frame rate; the stated range holds the true speed 92–100% of the time (simulated) | An estimate with an honest range, not a radar |
| From behind, on the pitch, nothing marked (§9l) | Rendered deliveries, hands off: pitch found on 12 of 12 in 3–8 s; release height 3.8 cm mean (worst 6.2); front heel 5.3 cm (worst 11.8); stride 5.9 cm (worst 14.8). Real clips from behind: pitch found on 12 of 19; the rest have no readable creases and are reported as not measurable | Where the ball was let go, the feet and the stride in real metres |
| Ball tracked from one camera behind the arm (§9l) | Rendered deliveries, hands off: speed 1.5% mean (worst 3.3%) on nine balls; where it pitched 10 cm along the pitch (worst 20), 0.7 cm across | Speed with a ± of 3–4%; line and length |

All the angles a coach sees are measured from the 2D keypoints on the video; the 3D body is drawn from a 3D estimate
that is less accurate, which is why no rating uses it.

## 1. How it was tested

**Synthetic deliveries with exactly known answers.** A scripted delivery is posed on the Anny body model and rendered
(the camera sees a body, not a stick figure), so every joint, angle and event is known. 17 clips vary:

- frame rate: 30, 60, 120 and 240 fps;
- view: side-on and from behind the bowler;
- technique: front knee braced (165°/170° at landing/release), bent (150°/140°) and collapsing (160°/125°); trunk upright (27°) or bent (42–44°); side-bend 20°, 36° and 54°;
- bowler: 1.62 m (height not entered), 1.80 m and 1.95 m;
- camera: bowler half the usual size (far away), and "phone quality" (480p, JPEG at quality 35, 25 px handheld shake).

Each clip was analysed by the **browser engine** (at the time: YOLO11n/s pose, MotionBERT-Lite int8; the pose models have since been replaced, see §9h) with the
bowling arm set, as a user answering the app's arm question would, and by the **Python reference engine** with the same
3D model. Truth is measured on the rendered body with the same definitions the app uses.

**Real footage.** Release frames were marked by eye (one annotator, before looking at the new results) on 8 real clips:
a club match side-on, two broadcast clips from behind, three Wikimedia Commons county and club clips, a spinner, and a
240 fps net clip. Foot contacts could be marked on the club clip only (elsewhere the feet are hidden or at the frame edge).
The club clip was also re-analysed at 480p, with heavy JPEG compression, mirrored, and cropped.

**Ball speed.** 20,000 simulated deliveries (95–150 km/h) with quadratic air drag (new to old ball), a bounce anywhere
from 9 to 16 m that keeps 70–92% of the horizontal speed, a release point from 0.2 m behind to 0.7 m in front of the
popping crease, and each mark a frame off either way, run through the app's own `paceFrom`.

## 2. Key moments

| | Browser, side-on (7 clips) | Python, side-on (10 clips) | Browser, behind (3 clips, view read correctly) |
|---|---|---|---|
| Release | 4 ms (worst 17) | 1 ms (worst 12) | 0 ms |
| Back-foot contact | 15 ms (worst 33) | 19 ms (worst 33) | 0 ms |
| Front-foot contact | 16 ms (worst 33) | 16 ms (worst 33) | 17 ms |
| Follow-through | 66 ms (worst 100) | 52 ms (worst 183) | 39 ms |

Real clips, release frame against the hand-marked window:

| Clip | Camera, fps | App | By eye | Error |
|---|---|---|---|---|
| Club match | side-on, 25 | 39 | 39–40 | 0 |
| Bumrah, broadcast | behind, 30 | 47 | 47–48 | 0 |
| Shami, broadcast | behind, 30 | 32 | 32–33 | 0 |
| Keedy, Commons | behind, 30 | 118 | 117–118 | 0 |
| Hatfield, Commons club | front-on, 30 | 101 | 101–102 | 0 |
| Net session (Pexels) | behind, 240 | 225 | 218–226 | 0 |
| Bohemians, Commons club | front-on, 30 | 147 | 148–149 | −1 frame (33 ms) |
| Parry, Commons, spinner | front-on, 30 | 281 | 284–285 | −3 frames (100 ms) |

The release rule looks for the bowling arm's fast final upswing, which a slow spinner's arm does not make as sharply.
On the club clip the foot contacts matched by eye exactly (back foot 31, front foot 36).

## 3. Measurements

Browser engine, side-on, mean absolute error (worst), on the 7 clips where its pose model kept left and right apart:

| Measurement | Error |
|---|---|
| Front knee at front-foot contact | 1.0° (3.7°) |
| Front knee at release | 3.5° (8.3°) |
| Back knee at back-foot contact | 7.7° (9.1°), always read low |
| Trunk lean at release | 2.1° (3.7°) |
| Trunk flexion, landing to release | 2.2° (4.6°) |
| Stride length, % of height | 3.3 (6.4) |
| Release height, % of height | 7.4 (13.7) |
| Front-foot contact to release | 19 ms (33 ms) |

On a bent front knee (140° at release) the browser read 140.3°; on a collapsing one (125°) it withheld every body
measurement because it judged the camera angled. The Python reference reads bent knees 14–15° straighter than they
are (154° for 140°): its larger pose model places the knee keypoint on the front of a bent knee. The 2D image angle of
the rendered body equals the truth exactly, so this is the detector, not the camera.

From behind (browser), with the view read correctly: side-bend 2.6° (5.9°) across bends of 20°, 36° and 54°;
release height 5.4 (11.1) points.

## 4. 3D skeleton and body

| | Side-on | From behind |
|---|---|---|
| 3D joints, PA-MPJPE (browser) | 105 mm (worst clip 113) | 238 mm |
| 3D joints, PA-MPJPE (Python, same 3D model) | 83 mm (worst 99) | (view misread, see §5) |
| Body mesh surface at back-foot contact / front-foot contact / release (browser) | 9.3 / 9.6 / 11.7 cm | 20 / 28 / 28 cm |
| Body mesh at release (Python) | 8.7 cm | |

PA-MPJPE is the mean distance per limb joint after the best rotation, translation and scale, the usual measure for
single-camera 3D pose. Research lifters report roughly 35–60 mm on lab datasets of everyday movement; 105 mm here is
about twice that, partly because the joints are compared with the body model's joint centres (a slightly different
definition) and because a fast bowling action is far from the lifter's training data. From behind, depth is the axis
the camera can't see, so the 3D is much looser; Seamly takes no rating from it. Entering the wrong height
(1.62 m assumed as 1.80 m) adds about 3 cm to the mesh error, all of it overall size.

## 5. Where it fails

| Situation | What happened | How often |
|---|---|---|
| Left and right limbs confused by the pose model | Wrong arm or leg measured: on one clip trunk lean read 85° off, on another the front knee 22° off | 3 of 11 side-on synthetic clips (the faceless, symmetric mannequin swapped 35–72 times per clip); 1 of 17 real clips (a front-on club clip, release still right) |
| Faceless mannequin from behind read as front-on | Events 5–15 frames off, side-bend 26–35° off. Setting the view to "Behind" in Detection & settings now repairs it (since 2026-10-27): events within 1 frame, side-bend 6° and 0.5° off, 3D 239–244 mm | 2 of 5 rear-view synthetic clips; 0 of 7 real rear-view clips |
| Phone quality (480p + JPEG + shake) | Side-on: errors of 8–24°. From behind: refused, "couldn't find a delivery" | 2 of 2 |
| Resolution alone, 480p (Python engine) | Release 17 frames early, view misread, body metrics withheld | JPEG alone and shake alone were fine |
| Tight crop with the bowler near the frame edge (real clip) | Release 2 frames later, trunk lean +21°, score 72 → 88 | 1 of 4 real-clip variants |

Real-clip robustness, club match, change against the original analysis:

| Copy | Release | Front knee (landing / release) | Trunk lean | Stride | Release height | Score |
|---|---|---|---|---|---|---|
| 480p | same frame | −1.3° / +2.0° | −0.4° | +2.1 | +0.5 | 72 → 64 |
| JPEG quality 30 | same frame | −2.0° / +1.0° | +0.1° | −2.4 | +6.5 | 72 |
| Mirrored (arm set to right) | same frame | +1.5° / +2.1° | −0.1° | +0.2 | −1.2 | 72 |
| Cropped to 80% | +2 frames | −2.1° / +5.9° | +20.6° | −4.6 | −5.6 | 72 → 88 |

## 6. Ball speed (simulated)

| Frame rate | Pitch frame | Median error | 95% within | Range holds the true speed |
|---|---|---|---|---|
| 30 fps | not marked | 6.5 km/h | 20.4 km/h | 98% |
| 30 fps | marked | 5.5 | 16.9 | 94% |
| 60 fps | not marked | 4.9 | 14.1 | 99% |
| 60 fps | marked | 3.6 | 11.1 | 93% |
| 120 fps | not marked | 4.8 | 12.2 | 99% |
| 120 fps | marked | 2.9 | 8.5 | 93% |
| 240 fps | not marked | 4.8 | 11.3 | 100% |
| 240 fps | marked | 2.8 | 8.1 | 92% |

Without the pitch frame the estimate reads about 3 km/h high on average (the bounce is assumed to cost a little more
than it does in this simulation); with it, under 1 km/h. This test led to two changes: the range now allows a frame's
slip at both the release and the arrival (it held the truth only 80–91% of the time with the pitch marked before), and
only readings above 175 km/h are refused (a genuine 150 km/h ball at 30 fps could read 165+). The simulation's bounce
and release-point assumptions are themselves estimates; a radar session at the nets is the real test.

## 7. What this means for a coach

- **Trust:** the key moments and the timings, front-knee bracing (landing and release), trunk lean and flexion, stride
  length, and side-bend from behind the stumps. Differences of a few degrees between two clips are within the error.
- **Use as a guide:** release height (±7 points), back knee (reads about 8° low), ball speed (always with its range).
- **Don't read numbers off the 3D body:** it is 10 cm off side-on and 25 cm from behind; it shows the shape of the
  action. Every number comes from the video.
- **Filming matters most:** 720p or better, the whole body well inside the frame, side-on or straight behind the
  stumps. When the app asks which arm bowls or says the camera is angled, its numbers for that clip are not reliable.

## 8. Real IPL net clips (2026-10-27)

Eleven short cuts of IPL players bowling in the nets, from features on the official site (iplt20.com, streamed to any
visitor; kept on the laptop, never published). Each is one camera shot from an edited video: 0.6–1.9 s at 24–25 fps,
starting at the bound or later, so there is no run-up. Release frames were checked by eye on zoomed frames around
each release.

| | Result |
|---|---|
| Release frame | within one frame on 8 of the 9 cuts checked by eye (ipl01, 02, 05, 07, 09, 10, 12, 13); two frames early on a close-up of a spinner (Varun Chakaravarthy). Two cuts weren't checked by eye: against the scout's rough estimates they are 2 and 5 frames early (ipl08 starts with the arm already overhead) |
| Delivery found | 10 of 11 at first; the eleventh starts mid-swing, so the arm's sweep measured 140° (the bar was 150°). A sweep cut short by the start or end of the clip now counts from 120° at 450°/s or more (both engines) |
| Camera view | with no run-up in any cut and the feet below the frame in 7, the 2D view cues are mostly missing: 10 of 11 are now marked angled or uncertain, so plane-specific measurements are withheld with the reason shown. Before, one cut filmed from behind and to one side (where a forward lean shows up as side-bend) read a 57° side-bend and raised a back-health flag |
| Body out of the picture | close-ups put the feet below the frame and the bowling hand above it at release; a capture tip now says so, and nothing measured from the feet (knees, stride, release height, head over the front foot) or from a hand past the top edge is rated |
| Motion blur at 24 fps | on the one cut still rated (ipl01) the bowling wrist's keypoint jumps to the front hand on the release frames, so its arm slot (71°) and release height (80%) are unreliable; the app already says release measurements are approximate at 24 fps |

After these fixes, nine earlier real clips (two broadcast, four Commons, the club match and two degraded copies of it) gave identical views, arms, events, scores and measurements.

What this footage can't show: none of the cuts has a run-up or a ball reaching the batter, so run-up speed and ball
speed couldn't be checked; at 24 fps one frame is 42 ms.

## 9. Two cameras, one ball (2026-10-28)

The same scripted delivery rendered side-on and from behind (the camera positions a coach would use), analysed by the
browser engine as a pair. Ground truth comes from the rendered body.

| | Side-on alone | Behind alone | Both cameras |
|---|---|---|---|
| Key measurements made (of 10) | 5.7 | 2.0 | 8.3 |
| Back-health checks made (of 3) | 0 | 1 | 2.7 |

Mean over three pairs (side-bend 20° and 54°, and the default delivery at 240 fps side-on with 60 fps behind). Values
taken from the camera that measures them keep that camera's accuracy; what the pair adds:

- **Back-foot contact** carried from the camera behind landed on the true frame of the 240 fps side-on clip (side-on
  alone had only estimated it, 6 frames early), which made the **back knee** and the **stride timing** measurable
  (10° and 40 ms mean error; the back knee is known to read about 8° low, so a red flag resting on a carried contact
  is shown as "watch" until the contact is confirmed on its own clip).
- **Release height** comes from both cameras: when they agree within 12 points, weighted by each camera's measured
  error (7.4 points side-on, 5.4 from behind, §3), otherwise from the camera behind. Mean error 6.7 points over the
  three pairs (6.4 on the default delivery, where the two agreed), against 21 side-on alone (two of those side clips
  swapped the mannequin's wrists) and 5.4 from behind alone: on three pairs the difference from the better camera alone
  is within the noise.
- **Alignment.** Lining the clips up at the release each camera found puts them as far apart as the two release
  frames' errors: 0–83 ms on five synthetic pairs (mean 50 ms; the renders share one clock, so the truth is known).
  Seamly instead matches the movement in both clips (wrists and ankles above the hips, in torso lengths) and keeps the
  releases only when the movement doesn't decide: 1–33 ms (mean 9 ms). Its peak is about a frame wide, so an error of
  two frames at 60 fps can stay; big ones (83 ms, a mannequin's release found five frames early) are removed.

The same-ball check only says "the same ball" when a stride timing both cameras saw agrees within a frame of each;
from behind the foot contacts are often too hard to see, so it usually says "check these are the same ball". On the
faceless test mannequin two of the five rear clips are read as front-on (§5): the pair is then refused with a clear
message, and setting the view to Behind (§5) makes it work.

**Real clips of different balls, paired on purpose** (the real side-on club clip with four real clips of other
bowlers, 25 and 30 fps): two were called "may not be the same ball" (left-arm against right-arm), one was refused
(the clip from behind reads as angled), and one, where the camera behind misread a right-arm bowler as left-arm,
was called "check these are the same ball" with "the movement doesn't line up (17% match)". How well the movement
matched didn't separate same from different balls (0.70–0.72 for two different bowlers, 0.70–0.82 for the same
rendered ball): bowling actions look alike. At 25–30 fps the stride's timing can't either (a frame each is ~75 ms,
and one such pair agreed within it), so the check now only says "the same ball" when a frame of each is short enough
(both 60 fps, or one in slow motion); otherwise it says "check" and why. The arm's last phase (upper arm horizontal
to release) is no longer compared: from behind or in front it was misread by over 100 ms on two of six clips, which
called a correctly paired ball "may not be the same ball".

**A clip at the wrong speed.** Slow motion saved at normal speed (a phone's usual export) makes that clip's time run
4× or 8× too long; analysed at normal speed its foot contacts are usually not found, and it can even read as angled.
Seamly looks for two things that agree: the clip's wrist rises to release far slower than any bowler's (under 1 torso
length a second on the slowed clips, 13–51 on every real and rendered delivery tested) or the stride's phases are a
whole number of times longer, and the movement matches better with that clip's time shrunk. The factor comes from the
wrist's rise time (20–80% of its climb), snapped to the factors phones use (60, 120 or 240 fps over the file's rate).

| Pair | Wrong speed found | Factor | After the one-click fix |
|---|---|---|---|
| 240 fps side-on + 120 fps behind saved at 30 fps (4×), analysed at 1× (refused: read as angled) | behind | 4× (measured 3.8) | "the same ball"; 9 of 11 measurements identical to the pair filmed right, the other two within 1° |
| 240 fps side-on saved at 30 fps (8×), analysed at 1×, + 60 fps behind | side-on | 8× (measured 9.3) | key moments within 4 frames (17 ms) of the clip filmed right; that file's left and right then read swapped on the faceless mannequin (trunk lean −41° for 38°), which the same render re-encoded at 240 fps didn't |
| 4 correctly paired rendered balls, 4 real pairs of different balls | none | — | — |

Matching the movement alone gave false alarms on two of the four real pairs (a wrist's rise is one bump, and one bump
still looks like another stretched), so it is only used to confirm.

## 9b. 3D replay: tested on seven real clips (2026-11-14)

The replay was run end to end on the bundled club clip and six more real clips (two Pexels net sessions at 100 and
240 fps, a Pexels portrait phone clip, a Wikimedia Commons club clip, two broadcast clips kept locally), from side-on,
behind and in front, right- and left-arm. All ran without errors. What the audit measured, and what it changed:

| Check | Before | After |
|---|---|---|
| Back knee at back-foot contact, skeleton against the measured callout (side-on) | 127° shown for 166° measured | 166° (the legs are re-solved to the knee angles measured on the video) |
| Front knee at landing / at release, skeleton against callout | 8° out | within 1° |
| "Back leg" stop | "collapses ≈126°" from the 3D estimate, contradicting the 166° measured four frames earlier | 169°, "holds firm", from the measured knees |
| Release height, skeleton against callout (six clips) | 4–15 points low | within 1 point on five; one broadcast clip still 14 low (its 110% is beyond the skeleton's reach, so one of the two is wrong there) |
| Planted foot slide, side-on | 18 mm back foot, 10 mm front foot | same |
| Arm ribbon on fast run-ins | smeared up to 3 m along the pitch | carried with the bowler: a clean fan |
| Bound too short to time (0.08 s, three frames) | reported as a 4 cm jump | not reported (needs 0.12 s and three frames in the air) |
| Bone-twist flips between frames | none (worst turn 0.61 of a full cosine) | none |

Jump clearance by clip: 0.17 m (broadcast, 30 fps, 0.22 s in the air), 0.07 m (100 fps net), 0.37 m (240 fps net,
0.47 s in the air); none on clips that start too late to show the bound. The kinetic chain was timed on the 240 fps
clip only: hips, then trunk, then arm and hand, in order; at 25–60 fps it shows the bars but gives no verdict.

Not checked, because there is nothing to check it against: jump clearance and length against a measured jump, the
kinetic chain's timing against motion capture, and the assumed run-in on clips from behind.

## 9c. International match footage (2026-11-14)

Ten deliveries by ten bowlers, cut from the official bcci.tv match highlights of two 2026 internationals (India v
Afghanistan, only Test, day 1; India v New Zealand, 1st ODI): the broadcast camera high behind the bowler, 1080p,
25 fps, each a single shot of 1–3 s. Clips are kept locally and not redistributed. Run in full Chrome; every key
moment was then checked by eye against the frames, and the bowling arm against the bowler's known arm.

| Bowler | Usable? | Camera read | Arm read (true) | Release frame by eye | Release height | Side-bend |
|---|---|---|---|---|---|---|
| Zia-ur-Rehman | yes | behind | left (left) | right | 98% | 65° |
| Saleem Safi | yes | behind | right (right) | right, ball leaves next frame | 80% | 32° |
| AFG seamer ("Malik") | yes | behind | right (right) | right, ball leaves next frame | 114% | 27° |
| Kharoti (spin) | yes | behind | left (left) | within a frame | 108% | 35° |
| Mohammed Siraj | yes, clip starts at back-foot contact | behind | right (right) | right | 88% | 39° |
| Harshit Rana | yes | in front, **wrong** (fixed: now behind) | right (right) | right | 82% | 51° |
| Ravindra Jadeja (spin) | yes | behind | right, **wrong** (left); 20% sure, and the page asks | right | 117% | 7° |
| Kuldeep Yadav (spin) | yes | behind | left (left) | within a frame | 86% | 18° |
| Azmatullah | **no**: followed the batter's swing | – | – | – | – | – |
| Prasidh Krishna | **no**: took an arm turn in the gather for the delivery, 3-frame window | – | – | – | – | – |

What this shows, and what was done:

- **Key moments are reliable on broadcast footage** when the bowler is found: release within one frame on all eight.
- **Two of ten were not analyses of the delivery at all** and were still presented with a score. They are now caught:
  an analysis whose key moments sit on top of each other, or whose "release" has the hand at chest height with a
  low release height, is marked "can't be trusted" and its 3D replay is locked (`lib/sanity.ts`). The same two clips
  analysed correctly in a different browser build: tiny decoding differences tip the bowler-finding step, which is
  the next thing to harden.
- **Behind or in front** is now decided by which side of the picture the right shoulder is on (right on all 13 real
  behind/front clips, including the one the 3D direction of travel got wrong), in both engines.
- **The bowling arm** was wrong once in eight (a 2–2 split of the cues, 20% confidence); the page already asks the
  user to confirm the arm when it is unsure.
- **Magnitudes from this camera are not trustworthy.** Release heights of 80–88% of height for international seamers
  are too low (they release well above their own height), and side-bends of 51° and 65° are too high: the broadcast
  camera looks down on the bowler from high behind, which shortens heights and turns forward lean into apparent
  side-bend, and the camera's height isn't estimated. From this camera the numbers are good for timing and for
  comparing the same bowler ball to ball, not as absolute values.

## 9d. Joint positions against a much larger pose model (2026-11-14)

How close the browser's keypoints are to the best free reference available here: YOLO11x-pose on a 960 px crop,
flip-averaged (about 20 times the browser model's size, far too slow for a phone). 550 frames from 15 real clips
(ten international deliveries, two IPL net clips, three club and net clips). Error is the distance to the reference
keypoint in torso lengths (shoulders-to-hips), over keypoints the reference is confident about. This is agreement
with a stronger model, not with motion capture.

| | Whole body | Arms, within 4 frames of release |
|---|---|---|
| Browser model as shipped (YOLO11s on a 384 px crop) | 0.111 | 0.137 |
| The same model on a 640 px crop | 0.102 | 0.127 |
| YOLO11m on a 640 px crop | 0.094 | 0.115 |

- **The model was not the main problem; the clean-up was.** On 13 of the 15 clips the keypoints the app stores are as
  good as the detector's own. On the two clips filmed from in front they were far worse (wrists 0.61 and 0.86 of a
  torso length out, against 0.15 from the detector): the left/right swap repair follows the smoothest motion, and a
  bowler seen from in front really does cross sides as they turn, so the repair relabelled the arms for 31 of 66
  frames on one clip and the whole body for 160 of 361 on the other.
- **Fixed on one, not on the other.** A repair to the arms is now checked against the body (shoulders against hips,
  elbows against shoulders) and refused where it would hang the limb from the far side. Club clip from in front,
  re-analysed in Chrome: wrists 0.61 → 0.19, elbows 0.52 → 0.14, frames with both wrists on the wrong arms 20 → 2 of
  45; its key moments did not move. The bundled "club match from in front" example is that clip and was regenerated.
  The 100 fps net clip from in front is unchanged (wrists 0.86): there every limb is relabelled together, which looks
  the same as the whole-body mirroring the repair exists to undo on a figure seen from behind, and a rule that told
  them apart by the face failed on the faceless test figure. Its key moments and arm are unaffected; its drawn arms
  are crossed for part of the clip.
- **A larger crop was tried and not shipped.** Running the same model on a 640 px crop (WebGPU only) is 8% closer to
  the reference on average, but in Chrome it moved two releases that had been checked by eye on the international
  clips (one bowler's arm flipped to the wrong side, another's release went three frames late and tripped the
  hand-height warning), so the gain did not survive contact with the events. Unchanged key moments on six re-run
  clips (two international, Bumrah, two club, one net) was the bar for the fix that did ship.

**Arm slot in the 3D replay.** From behind or in front, the skeleton's bowling arm at release leaned by a different
angle from the one measured on the video (ten rear-view analyses: differences of 0 to 39°, because the arm's circle is edge-on
to the camera and the 3D estimate has least to go on). The replay now turns the arm about the pitch's line to the
measured arm slot, eased in and out round release, and draws the swing plane through it; the hand ends within 5 cm of
where it was. Side-on, where the lean lies along the camera's view, the plane is drawn from the 3D estimate and no
angle is quoted.

## 9e. Face it: the simulated flight (2026-11-14)

Face it (`frontend/src/lib/flight.ts`) flies a ball from the bowler's release point to the batter. Nothing here is
measured on a real ball in flight: this section is about whether the physics is computed correctly and whether its
constants give the figures real deliveries show. `frontend/tests/flight.test.ts` holds every check below.

**The integration is right.**

- With drag switched off, the pitching time, the pitching point and the speed at the pitch match the textbook
  parabola to a millimetre and three decimal places of a second.
- With drag, swing and the bounce on, the result was compared with a second implementation written separately for
  the test: fourth-order Runge-Kutta at a tenth of the time step, with the bounce found by bisection. Over four
  deliveries (86 to 148 km/h, with and without swing) the two agree to within 4 mm at the pitch and at the batter,
  0.2 ms in arrival time and 0.02 m/s in arrival speed.
- Aiming: over 180 combinations of pace (75 to 150 km/h), length (0.8 to 12 m), line and swing, the ball pitches
  within 1 cm of the length asked for and passes the stumps within 3 mm of the line.

**The constants give believable deliveries.** From a release 2.10 m high, 1.2 m in front of the bowler's stumps:

| Pace at release | Length (from the batter's stumps) | Release angle below horizontal | Hand to bat | Speed into the pitch | Speed at the batter | Height at the stumps | Length per degree |
|---|---|---|---|---|---|---|---|
| 150 km/h | 1.2 m (yorker) | 3.5° | 454 ms | 134 km/h | 134 km/h (before it pitches) | 16 cm | 1.8 m |
| 140 km/h | 7 m (good) | 7.5° | 515 ms | 130 km/h | 107 km/h | 74 cm | 1.0 m |
| 140 km/h | 11 m (short) | 13.1° | 541 ms | 134 km/h | 105 km/h | 141 cm | 0.5 m |
| 125 km/h | 7 m (good) | 6.9° | 576 ms | 117 km/h | 95 km/h | 72 cm | 0.9 m |
| 100 km/h | 5 m (full) | 3.0° | 703 ms | 93 km/h | 77 km/h | 56 cm | 1.0 m |

A 140 km/h ball taking about half a second, losing about a tenth of its speed in the air and reaching the batter
at about three quarters of its release speed is what ball-tracking broadcasts show, and a good-length ball arriving
at the top of the stumps is what "good length" means. The average speed to the batter as a share of the release speed
stays inside the 0.76-0.95 the ball-speed measurement (§6) already assumes, so the two features agree with each other.

**The release point.** On all four bundled examples the release point is the bowling hand at the release frame,
1.84 to 2.09 m high, by the bowler's crease, on the bowling arm's side, and its height is the one measured on the
video. A pace marked on the clip becomes the starting pace; a marked pitching frame becomes the starting length
(tested by marking a pitch 0.35 s after release and checking the flight to that length takes 0.35 s).

**In the browser.** Run in GPU Chrome on the four bundled examples, at desktop and phone sizes, with no errors: the
on-screen clock stops at the computed hand-to-bat time; a 150 km/h in-swinging yorker to a left-hander, a 145 km/h
bouncer and a 70 km/h lob all play and report; the dialog closes on Esc and returns focus to its button.

**What it does not claim.**

- The flight is not the ball in the video. Only the release height is measured; the bowler's distance from the
  stumps and the hand's position along the pitch are the 3D scene's (the front foot is stood 0.22 m behind the
  popping crease, 0.62 m from middle stump).
- Heights scale with the bowler's height, 1.80 m unless it was entered.
- One bounce model (55% of vertical speed kept, 87% along the ground): a firm pitch. A cricket ball dropped on a hard
  surface keeps 0.58 (R. Cross, University of Sydney); real pitches vary either side, and so will the height at the
  batter.
- Swing is a constant side-force coefficient up to 0.25 until the ball pitches (Test-match tracking spans about 0.1
  to 0.5); late swing, reverse swing, seam movement and spin are not modelled.
- The 0.2 s "last look" is a typical visual reaction time (McLeod 1987), not a measurement of any batter.
- The batter's-eye picture uses a long lens on the bowler that opens out as the ball comes, and the ball has a glow,
  so it can be seen on a phone. Timing is real; apparent size early in the flight is not.

## 9f. Ball tracking from one camera (2026-11-15)

**What it is.** `frontend/src/lib/camcal.ts` solves a pinhole camera (zoom, direction, position: seven unknowns) from marked crease corners and stumps, whose places on the ground are fixed by Laws 7 and 8. `lib/ballfind.ts` cancels the camera's own zoom and pan between frames by matching patches, takes a three-frame difference to find small moving blobs, and links them into smooth chains. `lib/balltrack.ts` fits one flight through the sightings by least squares: position and velocity in the air (gravity, drag coefficient 0.45, a swing side-force), the bounce where the flight meets the ground, and a free velocity off the pitch. `lib/tracker.ts` ties them together; `components/BallTracker.tsx` is the screen.

**What one camera cannot see, and what stands in for it.** A picture gives a line of sight, not a distance. Three things fix the distance: the ball is on the known ground when it pitches; gravity and the frame clock; and the release, which is near the popping crease (the front foot the analysis found, on the ground, and the Laws' own 1.22 m). After the bounce the speed kept along the ground leans on a prior (0.87 ± 0.08 of the speed in). In sunshine the ball's shadow is a second line of sight; through a long lens it still leaves one direction open (how far along the pitch the sun pushes shadows), which marking the shadow of something upright closes.

**Uncertainties.** Each figure's ± is the least-squares covariance pushed through to that figure, scaled up when the flight fits worse than a pixel and a half, plus the spread from re-fitting twelve times with the pitch marks nudged by their own misfit, plus 1.5% of the speed for the drag coefficient.

### Checks with exact truth

| Check | Result |
|---|---|
| Camera from 12 exact marks, five camera placements (phone low and high, broadcast long lens, behind the batter) | marks reproduced to < 0.02 px; any point above the pitch lands within 0.3 px |
| Flight from exact sightings (broadcast 25 fps, phone 60 and 30 fps) | speed within 0.5 km/h, length within 5 cm, path within 8 cm everywhere |
| 120 simulated deliveries with 1.5 px noise on the ball and the marks, release known to ± 0.4 frame and ± 0.3 m | root-mean-square error: speed 5.8 km/h (broadcast 25 fps), 3.8 (phone, high tripod, 60 fps), 1.9 (phone, low, 60 fps); length 6, 7, 12 cm; line 1.2 cm; height at the stumps 8, 5, 3 cm. The truth is inside 2 sigma 88 to 100% of the time |
| Whole pipeline on frames rendered in the test suite (`tests/tracker.test.ts`: textured turf, painted creases, ball and shadow, 60 fps; 30 fps with no shadow; a camera zooming 1.6x at 50 fps) | every case inside: speed 6 to 9 km/h and 3 sigma, length 30 cm, line 5 cm, height at the stumps 15 cm |
| Whole product in Chrome on rendered films with the mannequin bowler (`backend/tools/synth_delivery.py`) | phone, 60 fps: 127.3 ± 5.5 km/h (truth 128), length 6.45 m (6.50), swing 12 cm (12.6), height 61 cm (60.5). Full HD, 60 fps (the bundled example): 129.0 ± 4.2 (131), 6.79 m (6.80), line -20 cm (-19.9), swing 14 cm (14.4), height 64 cm (63.1). Broadcast-style zoom at 25 fps, in the test harness: 141.2 ± 3.2 (141), 8.20 m (8.20), height 76.9 cm (76.9) |
| Camera-movement chain across a 1.7x zoom | the pitch marks carried to within 0.3 px |
| A release frame deliberately 9 or 14 frames wrong | the ball is still found; the release is taken from the ball; the length is unchanged and the speed's ± widens (to ± 13 to 31 km/h) |
| Frames with no ball | nothing is reported |

### Real footage: five international deliveries with the speed gun on screen

Clips cut from official BCCI highlights (25 fps, 1080p, a high camera behind the bowler's arm that zooms through the delivery). They are not in the repository. Each was run through the product in Chrome: the analysis, then eight crease corners clicked from coordinates read off a frame, then "Find the ball" with no further help. The gun figure is the broadcaster's graphic for that ball.

| Delivery | Gun (km/h) | Tracked (km/h) | Error | Sightings, fit | Notes |
|---|---|---|---|---|---|
| Pace, red ball, sunshine | 133.0 | 142.6 ± 9.1 | +7.2% (1.1 sigma) | 10, 0.8 px | pitched 9.22 m ± 5 cm. In the test harness, where the shadow was matched in 10 frames: 143.4 ± 6.0, and 138.9 ± 2.9 with the umpire's shadow marked for the sun's direction |
| Spin, red ball | 82.2 | 78.9 ± 4.2 | -4.0% (0.8 sigma) | 22, 1.2 px | pitched 7.05 m; 5° of turn |
| Spin, red ball | 80.9 | 86.4 ± 4.1 | +6.8% (1.3 sigma) | 23, 1.2 px | pitched 6.41 m; camera marks agreed to 2.0 px |
| Spin, white ball | 91.6 | about 83 ± 13 | -9.4% (0.7 sigma) | 19, 0.5 px | the analysis had the release 7 frames early (the wrong arm); the release was taken from the ball, and the speed flagged as rough |
| Spin, white ball | 86.8 | none | | | not found on its own: the analysis had the release 10 frames late. Marked by hand the ball was never seen to pitch before the bat, and the fit gave 55 to 58 ± 21 to 24: no speed worth quoting |

Mean absolute error on the four that tracked: 6.9%. All four are within 1.3 of their own sigma, so the error bars are doing their job; but this is four deliveries, one ground type of camera, and one frame rate. Length, line, swing and height at the stumps have **no ground truth** on real footage here (there is no Hawk-Eye data to compare with); what can be said is that the fitted flights pass within 0.5 to 1.2 px of every sighting, before and after the bounce, with gravity fixed at 9.81, and that scanning the assumed frame rate on the first clip gives the tightest fit at exactly 25 fps.

### What it does not do

- It is not Hawk-Eye: one camera, 25 to 60 frames a second, against six cameras at 340. Speed is the weakest figure; expect ± 4 to 9 km/h from broadcast footage and, by simulation only, ± 2 to 4 from a phone at 60 fps on a high tripod. No phone footage with a radar reading has been tested.
- It needs both ends' markings (or stumps) in shot on one frame (found automatically, around two taps, or marked by hand: §9g), and a ball that stands out for at least seven frames. A white ball on a pale pitch under cloud, nets with no creases, or a side-on camera will not track.
- A track that pitches at the bat (a half-volley) has nothing on the ground to fix its distance: the speed is shown as rough or not at all.
- The pose analysis can pick the wrong arm or moment on broadcast clips (two of five here). The tracker checks the flight against the release and falls back to the ball itself, but a speed needs the release frame: step to it and set it.
- "Hitting the stumps" is where the fitted flight goes, as if nothing were in the way, with the bounce's kept speed leaning on a prior when few frames follow the bounce.
- Finding the ball takes 4 to 20 seconds (longer for full HD at 60 fps).

## 9g. Finding the pitch without marking it, and two guards against false tracks (2026-11-15)

**What it is.** `frontend/src/lib/autopitch.ts` finds the crease pattern in one frame. Whiteness is smoothed along each line's own direction and thin ridges are kept; lines across the picture are voted for one at a time (each one's pixels removed before the next, so a bold popping crease does not hide the faint bowling crease beside it); sets of four whose spacing is the Laws' spacing in perspective (0, 1.22, 18.90, 20.12 m) are kept, with a hidden bowling crease filled in from the other three; return creases are short upright ridges that cross the bowling crease, reach the popping crease and carry on behind (a wide guide line or a stump does not); four corners give a ground homography, the whole pattern is scored against the paint, and the camera is polished against every stretch of crease that can be seen. A fit is refused if the bowling crease runs on past a "return crease" (the pattern laid over part of the pitch), if the strip between the creases is grass-green, or if the camera would be tilted sideways or somewhere no camera could be. The answer is the same eight corner marks a person would tap, so everything downstream is unchanged.

Two ways in: with no help (accepted only at a high bar: both ends, all four return creases), or around **two taps on the middle stumps**, which tell it where to look and let fainter paint through. Corner-by-corner marking remains.

| Check | Result |
|---|---|
| Rendered pitches with exact truth (`tests/autopitch.test.ts`: noise, mowing stripes, wide guide lines, blocks standing where the umpire, bowler, batter and keeper hide the creases) | every corner within 1.5 px (empty pitch) and 2 px (with people); faint paint with two taps 9 px off: within 2.5 px. No pitch in view, or a strip with no creases: nothing found, with or without taps |
| Rendered broadcast-style film (`synth_delivery.py`), no taps | corners 1.5 px from the truth on average, worst 2.1 |
| Four BCCI frames marked by hand earlier, two taps | 0.9, 2.0, 1.9 and 3.8 px from the hand marks on average (the hand marks are themselves good to a pixel or two) |
| Fifteen real broadcast frames, no taps | 2 accepted, both right; 13 declined; none accepted wrongly |
| Thirteen real broadcast frames, two taps read off the frame by eye | 7 accepted, all right by eye; 6 declined (soft, heavily compressed pictures in which the creases are barely there) |
| In Chrome on the five BCCI clips | pitch found with no taps on three, with two taps on the other two |
| 22 more clips from a public set of compressed broadcast deliveries (Hugging Face `taha1418/Cricket_Delivery_Videos`, test use only, not in the repository), no taps | pitch found on 1; the rest asked for taps. On the five of these tried with two taps, found on 1. These pictures are too soft for the finder; it says so rather than guessing |

**What it does not do.** It is built for a camera that looks down the pitch from height (a broadcast camera, a club's streaming camera, a phone on the pavilion balcony). From a phone at head height behind the stumps the far creases are a few pixels apart and it will usually decline; mark the stumps and corners by hand there. An earlier version accepted a half-width fit on one real frame and a wrong fit on the rendered phone view; the checks above are what refuse those now, and both are in the tests or were re-run.

**Two guards added to the ball finder,** both from a real failure: with the pitch found on a different frame, one spin delivery came back as 160 km/h.

- *A limb is not a ball.* The bowling analysis's skeleton is carried into the tracker. A flight with more than a quarter of its sightings on the bowler's body (within 0.3 of a torso length of a limb) is refused.
- *A flight cannot start before the release, and a release taken from the ball must start at the bowler.* With the analysis's release frame, sightings more than 1.2 frames ahead of it are refused. When the release has to be taken from the ball itself, the first sighting must be within a torso and a half of the bowler in a frame where the bowler was found: a ball first picked up half-way down the pitch fits just as well as one released there at twice the speed, and that is exactly what the 160 km/h was.

`tests/tracker.test.ts` covers both. The five BCCI deliveries, re-run in Chrome through the new flow (pitch found by the app, no corner marking):

| Delivery | Gun (km/h) | Tracked (km/h) | Error | Pitch found |
|---|---|---|---|---|
| Pace, red ball | 133.0 | 142.3 ± 9.1 | +7.0% | two taps |
| Spin, red ball | 82.2 | 78.9 ± 4.2 | -4.0% | two taps |
| Spin, red ball | 80.9 | 86.8 ± 4.1 | +7.3% | on its own |
| Spin, white ball | 91.6 | about 97 ± 13 (flagged rough) | +5.9% | on its own |
| Spin, white ball | 86.8 | none: "could not be picked out" | | on its own |

Mean absolute error on the four that tracked: 6.1%, each within 1.5 of its own sigma. The speeds match the hand-marked runs in §9f to within 0.4 km/h on three; the fourth moved from 83 to 97 because the pitch was found on a different frame of a zooming shot, which is the size of change its ± 13 allows. The accuracy of the speed itself has not improved: it is still a single 25 fps camera. What changed is that nobody has to mark the pitch, and a wrong answer that used to be possible is now refused.

**Hugging Face.** Searched for a model that could do this job better (2026-11-15): there is no cricket ball tracker or pitch-keypoint model of usable quality (one hobby YOLOv8 ball detector trained on a Kaggle set, with weights under a licence that does not suit a product; TrackNet weights for tennis and badminton only). The public delivery-video set above was the useful find: about a third of its clips show the speed gun, but most are too compressed for the creases to be found, so it did not enlarge the speed-gun table.

## 9h. New pose models, free for any use, and the rules retuned on them (2026-11-18)

The website's two pose models were replaced: **RTMO-s** (finds everyone in the frame) and **RTMPose-m** (reads the
bowler's joints on a crop, 26 keypoints), both from OpenMMLab under Apache-2.0, in place of YOLO11n/s-pose
(AGPL-3.0). The first download grows from about 70 MB to about 110 MB; analysis is faster (about 28 s against 40 s
for a 1.5 s clip at 60 fps on the test laptop). The Python engine in `backend/` still uses YOLO and does not have
the rules below.

**Synthetic clips with exact truth** (same 17 clips as §1, same Chrome, bowling arm given):

| Side-on, 11 clips | YOLO11 (before) | RTMO + RTMPose (now) |
|---|---|---|
| Release | 21 ms (worst 167) | 2 ms (worst 17) |
| Back-foot / front-foot contact | 29 / 30 ms (worst 167) | 16 / 16 ms (worst 33) |
| Front knee at landing | 3.5° (worst 19.4) | 3.6° (worst 6.0) |
| Front knee at release | 8.7° (worst 29.2) | 9.4° (worst 14.0) |
| Back knee at back-foot contact | 10.4° | 1.7° |
| Trunk forward lean at release | 28.3° (worst 84.6) | 4.6° (worst 8.0) |
| Stride length | 6.0% | 2.7% |
| Release height | 10.3% | 6.6% |
| 3D joints (PA-MPJPE) | 172 mm (worst 294) | 80 mm (worst 106) |

The front knee at release reads about 9° too straight with every strong model tried (YOLO11x and RTMPose at two
sizes as well), so that offset belongs to the test figure, not to the model. From behind (6 clips) the release is
within a frame on 4 (mean 53 ms over the six, against 132 ms before); on the other two the faceless grey figure is
read as facing the camera, which mirrors left and right. Real bowlers filmed from behind are not read that way
(below).

**Real clips.** 39 clips were run in Chrome on both versions: the three bundled examples, Bumrah and Shami broadcast
clips, eleven Wikimedia Commons and Pexels clips, the ten international deliveries of §9c and the eleven IPL net cuts
of §8. Release frame, bowling arm and camera side were checked by eye on the frames for 23 of them.

| Clip | By eye | Before (YOLO11) | Now |
|---|---|---|---|
| Club match, side-on | 39–40, left arm | 39 | 39 |
| Club match, front-on | 46, right arm | 46 | 46 |
| Nets from behind, 60 fps | 54–55 | 55 | 54 |
| Bumrah / Shami, broadcast | 47–48 / 32–33 | 47 / 32 | 47 / 32 |
| Keedy / Hatfield / net session | 117–118 / 101–102 / 218–226 | 118 / 101 / 225 | 118 / 101 / 225 |
| Bohemians, front-on | 148–149 | 147 | 147 |
| Parry, spinner, front-on | 284–285 | 281 | 283 |
| International, right-arm seamer (a) | 121–122, right, behind | 128, **left** (the other arm's swing in the follow-through) | 122, right, behind |
| International (b) | 14, right, behind | 31, **left, in front** | 14, right, behind |
| International (c) | 15, right | 15 | 15 |
| International, left-arm spinner (j) | 31, left | 24, **right** | 31, left |
| International, left-armer (k, Kharoti) | 27–28, left | 28 | 28 |
| International (nz k) | 21, right | 30, **left** (follow-through arm) | 21, right |
| International (nz g) | 17 | **no usable delivery** (3-frame window) | 17 |
| Net clip, 100 fps, front-on | 590–594, right | 622 | 595 |
| Aythorpe, club, front-on | 112, right | 105, **left** | 112 |
| Rendered clip with a tracked ball, 60 fps | 56–57 | **35** | 56 |
| IPL net cut 10 | 19, right | 18 | 19 |
| IPL net cuts 4 and 11 (close-ups, legs out of frame) | about 10 and 25 | 8 and 16 | 9 and 16 |

On these 23 checked clips the new version is within one frame of the eye on 22 and the old on 13; the one it misses
is a close-up of a spinner whose clip both versions cut short. Bowling arm: 23 of 23 against 17 of 23 (one of
the old six is the clip where it found no delivery). The "before" column is one run of the live version in headless Chrome on this laptop; §9c notes
that its bowler-finding step could tip either way between browser builds, and some of its misses here are that.

**What had to change besides the models** (all in the browser engine):

- *One person, counted once.* RTMO often returns the same skeleton two or three times with different boxes. The
  copies broke tracking (a broadcast clip's window ended 14 frames before the release). The same skeleton is now
  kept once.
- *The bowler through a crossing.* When the bowler ran past the umpire, re-tracking the delivery window swapped the
  two and the skeleton finished on the umpire. Each frame's bowler is now the detection that lies where the scan's
  bowler is, between the scanned frames either side.
- *The bowler, not the batter.* A batter lifting the bat sweeps the arms as widely as a bowler. Of two people who
  swing while both in the picture, the one who swings 0.25 to 1.2 s earlier is the bowler.
- *A cut between two shots of the same ground* (outfield to pitch, both green) is now found; before, the window ran
  back across it onto other players.
- *The bowling arm is the one that goes up and over.* A new cue: the wrist rising from below the shoulder to well
  above it and falling away within a third of a second. Seen from in front or behind the front arm can sweep the
  wider arc, which misled the existing cues.
- *The other arm's swing after the ball has gone* (ten of the clips show it, about 0.3 s after the release, often as
  high as the release itself) is no longer taken for the delivery: bent double with an arm in the air is the
  follow-through, and of two arms going over the top the first is the bowling arm.
- *Where to look for the release.* The search is anchored on the bowling arm's own up-and-over, and moves to it
  when the scan's widest arm turn was somewhere else (the gather, or the follow-through).
- *A wrist the model barely saw* counts for less, and a wrist misread for one frame at the top no longer ends the
  top early (the spinner in the table: three frames early before, one now).
- *Close-ups*: with the legs out of the picture from the first frame, low confidence in the legs no longer ends the
  window early.

What is not better: close-ups with the feet and the hand out of the frame remain guesses in both versions; the
faceless test figure from behind is still mirrored on two of six clips; and a spinner whose front arm goes over
the top before the release is told from a trailing arm only by the other cues (one such clip in the set, read
correctly, at 7% confidence, so the page asks which arm).

## 9i. On the pitch: the bowler measured in metres, from behind (2026-11-18)

Filmed from behind, both sets of stumps and the creases are in the picture, and the Laws fix their sizes. A few marks
on them give the camera (`lib/camcal.ts`); a heel on the ground then has one place on the pitch, and the hand above
the planted front foot has one height (`lib/onpitch.ts`). No height is typed in. The page (`OnPitch3D.tsx`) opens on
the video with the pitch drawn over it from the camera's own position, so the fit can be judged by eye, and then
lets the scene be walked round in 3D.

**What marks the pitch.** Nobody, since 2026-11-19: the app finds the creases itself when the analysis opens (§9k).
The first version asked for four taps, the foot and the top of the middle stump at each end; those are still there
for a clip the finder cannot read, and the figures below (made with exact marks) are the measurement's own accuracy,
whoever places the marks.

**Rendered deliveries with exact answers** (five clips from `backend/tools/synth_delivery.py`: phone on a tall
tripod twice, full-HD phone, tripod at chest height, a broadcast camera that zooms 1.75x through the delivery;
bowlers 1.65 to 1.95 m; analysed in Chrome, camera from exact marks):

| | Mean error | Worst |
|---|---|---|
| Release height | 1.9 cm | 4.0 cm |
| Release, distance from middle stump | 0.6 cm | 1.1 cm |
| Heel, across the pitch | 0.5 cm | 1.1 cm |
| Heel, down the pitch | 2.2 cm | 8.1 cm |
| Stride, heel to heel | 4.2 cm | 9.4 cm |
| Run-up speed (four clips) | 0.6 km/h | 1.0 km/h |

Every one of those errors is inside the ± the page shows for it. Taps a pixel and a half out move the release height
by 1.7 to 4 cm depending on the camera, and that doubt is added to each figure: the marks are nudged a dozen ways,
the camera solved again, and the spread carried through. The whole flow in Chrome on the phone clip, four taps
through to the page: release 1.92 m high and 44 cm left of middle stump (truth 1.90 m and 45 cm), camera 3.4 m up and
10.5 m back (exact).

**Real footage.** Two broadcast deliveries with the crease corners marked by eye:

| | Bumrah | Shami |
|---|---|---|
| Bowler's height, measured | 1.81 m ± 12 cm | 1.78 m ± 10 cm |
| Height as usually listed | 1.78 m | 1.73 m |
| Release | 2.02 m ± 6 cm high, 1.01 m from middle stump | 1.84 m ± 7 cm high, 0.77 m from middle stump |
| Front foot | heel 31 cm ± 23 behind the line: too close to call | hidden behind the back leg: not measured |
| Run-up | 22 km/h ± 5 | 31 km/h ± 5 |

The heights are 3 and 5 cm over the listed ones, about what boots add, and inside their ±. The listed heights are
public figures, not measurements of mine; nothing else on these two clips has a known answer.

**What it cannot do, and says so.**

- *Nets with no stumps at the bowler's end and no creases* (the bundled nets clip is one): there is nothing of known
  size at both ends, so the camera cannot be solved.
- *The front foot seen from straight behind* often lands hidden by the back leg. A "stride" under 45% or over 105% of
  the bowler's height is treated as a foot that was not seen: nothing is measured from it, and the release is placed
  a usual stride ahead of the back foot with a wider ±.
- *A landing frame that is a frame or two early* at 25 to 30 fps catches the foot still swinging through. A foot's
  landing spot is taken only from frames in which the heel has stopped in the picture.
- *A high camera looking only 8° down* (broadcast) turns 3 cm of doubt in a foot's height into 20 cm along the pitch.
  Heights and distances across stay good; the stride and the front-foot line carry ± 15 to 30 cm there and the
  no-ball call is usually "too close to call".
- *The bowler's height* is the top of the head through the run-up. The rendered figure runs crouched, and on the
  chest-height tripod clip it read 12 cm short of standing height; on the two real bowlers it read 3 to 5 cm over.
  Treat it as about right to 6 cm or so.
- *The camera's movement* is measured in the page from the frames themselves. The analysis's own estimate missed a
  slow broadcast zoom altogether (it reported a still camera through a 1.75x zoom), which would have put the feet
  metres out.
- The skeleton in the walk-round view shows each joint on its measured line of sight; how far forward or back each
  joint sits along that line is an estimate, and no figure is taken from it.

Not checked against a motion-capture lab, Hawk-Eye or a marked-out pitch with a tape measure.

## 9j. From behind in poor light, and how steady the answers are (2026-11-18)

Eight hand-checked clips were each altered five ways (re-encoded, mirrored, shrunk to 480p, darkened, shaken by hand,
and at half the frame rate where there were frames to spare): 30 copies, held to the originals' release frame, arm
and camera side. 24 gave the same answers. One of the six that did not was the nets clip from behind, darkened: the
model took the bowler's back for the front, so the clip read as filmed from in front with the other arm. A rule now
catches that: a bowler who shrinks by more than 30% a second through the run-up is running away from the camera, so
the camera is behind (from behind near the camera the clips shrink 35 to 100% a second; no front-on clip shrinks
more than 22%). With it, 25 of 30. The other five are all copies of one clip, the spinner of §9h that was already
right only at 7% confidence: re-encoded, it flips to the wrong arm.

Three clips that had never been checked by eye were checked. One release was within a frame (a club off-spinner).
Two are failures that remain: in a club clip that fades in on the delivery, the app analysed the umpire waving a
sweater 4 s later instead of the bowler; and in a very wide shot of a match with no bowler near the camera it
analysed a fielder instead of saying there was no delivery to analyse.

## 9k. Nobody marks anything: the pitch, the bowler and the ball found by the app (2026-11-19)

The first version of §9i asked for four taps on the stumps. Now, when an analysis of a clip from behind opens, the
app finds the pitch, measures the bowler on it and looks for the ball, and the figures simply appear on the page
(`lib/autocam.ts`, `lib/autopitch.ts`, `lib/stumpfind.ts`). Nothing is asked.

**The finding that shaped it: calibrate from the bowler's end.** A phone 10 m behind the stumps at 720p sees the far
creases a fifth of a pixel thick; no finder can read them. It sees the creases at the bowler's end two or three
pixels thick, and that end is where the bowler is measured. So how good is a camera worked out from one end only?
Sixty trials on each of five cameras (a phone on a tall tripod, a tripod at chest height, the umpire's eye, a club
boundary 25 m back, a broadcast gantry), with marks placed as well as each kind can be:

| Camera worked out from | Release height | A heel, down the pitch |
|---|---|---|
| The four crease corners at the bowler's end, each good to half a pixel; nothing else | 0.2 to 0.5 cm (worst 2) | 0.3 to 3.6 cm (worst 9) |
| The same, and the batter's wicket 4 px out | 0.4 to 0.7 cm | 0.4 to 6 cm |
| The two wickets alone (foot and top of each middle stump, good to a pixel and a half) | 1.3 to 5.3 cm (worst 14) | 4.4 to 16 cm (worst 37) |

The bowling crease, the popping crease and the two return creases are a ruler 2.64 m across and 1.22 m deep lying
exactly where the measuring is done; a stump is a ruler 71 cm tall. And a stump's ends are hard to find: its shadow
starts at its foot, and a crease painted behind it cuts it in two (the rendered clips showed both). So the wickets
are used to find the place, never to set the scale.

**How it looks.** In order, each answer checked before it is believed:

1. *The whole crease pattern, both ends* (§9g's finder), when a high or long-lens camera shows it.
2. *The creases at the bowler's end*, looked for around the bowler's wicket (three equal upright bars of a wicket's
   proportions, near where the bowler's back foot lands) or, when the umpire hides the stumps, around the bowler's
   feet. Return creases are proposed from pairs of paint pixels, so they may lean as far as a low, close camera makes
   them. The camera from the four corners is then slid onto the paint of the four lines (a hundred or more points).
3. *The two wickets alone*, as a last resort and with a wide ±.

On a tripod the bowler is first taken out of the picture (the middle value of each pixel over seven frames, leaving
out the bowler's own box), so nothing hides a crease. The checks: paint found on every one of the four lines (nine
points of thirty-five at least, because each line fixes something the others cannot: without the bowling crease the
camera's distance drifted and the feet came out 13 cm down the pitch), the paint within 1.2 px of the camera's lines,
and the bowler a bowler under that camera (a person's height, a release at a bowler's height, feet by the crease).
When no single picture is sure, the answer is the one several frames agree on.

**Hands off, in Chrome, on real clips filmed from behind** (upload, wait, read the page; run on 2026-11-24 with the
changes of §9l in; the rendered deliveries, where the answers are known exactly, are in §9l):

| Clip | Pitch found by, in | Release height | Stride, m | Front heel behind the line, cm | Height read, m | Ball, km/h | Speed gun on screen, km/h |
|---|---|---|---|---|---|---|---|
| International delivery a (Afghanistan bowling) | creases, 14 s | 2.11 ± 7 cm | 1.61 | +8 ± 13 |  |  |  |
| International delivery b (Afghanistan bowling) | near creases, 14 s | 1.89 ± 6 cm | 1.44 | +12 ± 12 |  | 129 ± 5 |  |
| International delivery c (Afghanistan bowling) | near creases, 7 s | 2.06 ± 6 cm | 1.71 | +46 ± 13 | 1.84 | 148 ± 6 | 133.0 (+11.0%) |
| International delivery h (Afghanistan bowling) | near creases, 7 s | 2.15 ± 7 cm | 0.83 | +64 ± 13 | 1.85 | 80 ± 6 | 82.2 (-2.7%) |
| International delivery k (Afghanistan bowling) | creases, 16 s | 2.02 ± 6 cm | 0.96 | +30 ± 13 | 1.70 | 81 ± 2 | 80.9 (+0.6%) |
| Bumrah, broadcast, 30 fps (1.78 m) | creases, 9 s | 2.09 ± 6 cm | 1.41 | +20 ± 14 | 1.80 |  |  |
| International delivery e (New Zealand bowling) | creases, 4 s | 2.00 ± 7 cm | 1.71 | +7 ± 13 |  | 129 ± 7 |  |
| International delivery g (New Zealand bowling) | near creases, 14 s | 2.15 ± 6 cm | 1.39 | +31 ± 14 | 1.87 |  |  |
| International delivery j (New Zealand bowling) | creases, 7 s | 2.04 ± 6 cm | 0.91 | +73 ± 14 | 1.77 | 87 ± 3 | 91.6 (-5.3%) |
| International delivery k (New Zealand bowling) | creases, 7 s | 2.20 ± 9 cm |  |  | 1.91 |  |  |
| Shami, broadcast, 30 fps (1.73 m) | creases, 4 s | 1.87 ± 8 cm |  |  |  |  |  |
| Bundled rendered delivery, 60 fps (release 1.90 m, 128 km/h) | near creases, 5 s | 1.91 ± 4 cm | 1.45 | +68 ± 8 |  | 131 ± 4 |  |

Pitch found on 12 of 19 real clips filmed from behind. Not found (so nothing is measured, and the page says so): IPL net cut 9; IPL net cut 10 (after 4 s); County spinner from the stands (after 18 s); Net session, 60 fps (after 17 s); Bundled nets clip (artificial turf, no creases) (after 14 s); International delivery f (New Zealand bowling) (after 14 s); County seamer from the stands (after 14 s).

Against the broadcaster's speed gun on 4 balls: 4.9% out on average, 11.0% at worst.

Bumrah is 1.78 m: the app read 1.80 m off his run-up. It gives no height for Shami (1.73 m), whose run-up read
32 km/h through the broadcast zoom, faster than anyone runs in, so nothing that leans on it is given. The two
spinners (Afghanistan's k, New Zealand's j) show in every figure: strides of 0.91 to 0.96 m, balls of 82 and 87 km/h.
The speed gun column is read off the broadcast graphic in the clip's own last frames; nothing in the app sees it.

**The ball.** With the pitch found, the frames after the release are searched as in §9f and the track is kept only
when it is tight (six or more sightings within 2.5 px of the flight, the speed's own ± under 15%). The release
measured on the pitch a moment earlier is now where the flight is told to start, in place of a rule of thumb about
where bowlers let go. Against the rendered deliveries the speed is within 1.5% on average and 3.3% at worst, and the line it pitched on within 1.5 cm (§9l). On the real clips above a flight tight enough to keep was found on six broadcast deliveries and on the bundled rendered delivery (131 ± 4 km/h against a true 128). Four of the six show the broadcaster's speed gun in the clip's last frames, and the app is 4.9% from it on average (§9l). The measured flight is drawn in the same 3D scene as the bowler, and over the video
in the camera's own view.

**The release is the top of the hand's arc, not the hand in one frame.** The hand is the fastest thing in the
picture: about a metre between frames at 30 fps. The frame taken as the release can catch it anywhere within half a
frame of the moment, and on the broadcast clips (25 and 30 fps) that alone made the release height uncertain by 19 to
41 cm, and low on average. But the ball leaves going nearly level (about 6 degrees below level for a fast bowler's
good-length ball, about level for a spinner's), and a hand on the end of a turning arm is going level at the top of
its arc: so the ball leaves at the top, to within a centimetre of height for anything from a yorker to a bouncer.
The top does not depend on catching the moment. It is the bowling shoulder, plus the arm's length from shoulder to
ball (as long as the upper arm and forearm are ever seen through the delivery stride, checked against what a person
of the bowler's measured height has), along the line the arm is seen on, which from behind stays put as the arm
turns. An arm caught leaning towards the camera or away from it is first put where it is (the part of its length
that does not show says how far it leans). A test arm turning 70 degrees a frame, caught 28 degrees before the top
and 21 degrees after it, came out within 2.5 cm of the true top either way, where the frame itself had the hand
13 cm low. On the rendered deliveries thinned to every frame rate from 20 to 60 a second (59 cases, each at every phase), with the plane the hand is on known, the release height came out 3.4 cm from the truth on average and 8.0 at worst, where the hand as the release frame caught it was up to 8.7 cm out; §9l changed how the top is read (from the frames themselves, weighed against the arm's length) and what it is read from (the arm's joints before they are smoothed in time).

**What it cannot do.** With no crease lines to read at the bowler's end there is nothing of known size where the
measuring is done: the bundled nets clip (artificial turf, no paint) and two county clips filmed from the stands
(creases too faint at 720p) are reported as not measurable, each after 4 to 15 s of looking. The four taps on the
stumps are still offered for those.

**Where the time goes, and one thing that was not kept.** A 1.7 s clip at 60 fps (104 frames) takes 19 s of work on
the test laptop once the models are in the browser's store (49 s the first time, 30 of it fetching and starting the
models): 9.0 s finding people in every frame (6.9 of it the model itself), 6.3 s on the joints, 2.5 s on the 3D
estimate, 0.5 s on the rest; fetching the frames is 2.2 s of that. Running each crop and its mirror image through
the joints model as one batch cut the joints step to 4.8 s, but on the browser's graphics backend the joints came
out up to 8 px different from two separate runs (the same model on a CPU gives identical answers either way), and
one clip's back-foot contact moved three frames. It was taken out.

## 9l. The accuracy loop: every rule scored against truth before it is kept (2026-11-24)

§9k was written from a handful of runs. Since then the same checks have been made into a loop that takes seconds:
the models' raw output for every test clip is saved once from Chrome, and the rules that turn it into answers
(key moments, bowling arm, the bowler on the pitch, the ball) are replayed on it in Node against what is known to be
true. A change is kept only if the score says so. Three sets of truth:

- **Twelve rendered deliveries** with everything known exactly: a phone on a tall tripod (720p), a phone just behind
  the umpire (1080p), a tripod at chest height and a broadcast gantry with a zooming lens, at 25 to 120 frames a
  second, bowlers 1.65 to 1.95 m tall, balls of 110 to 140 km/h.
- **The seventeen synthetic clips** of §1.
- **Thirty-nine real clips**, 23 of them with the release frame, the arm and the camera side checked by eye (§9h).

**The test figure had to be fixed first.** Its planted feet slid along the ground, the front foot by half a metre
between landing and release, so "where the heel landed" had no true answer. Each foot of the delivery stride is now
held where it lands. Then it turned out to let go half a metre past its front foot. Three real bowlers filmed
side-on have the bowling shoulder 0.21, 0.01 and 0.02 of their height *behind* the front ankle with the arm
upright, and the hips 0.17 to 0.23 behind it; the figure now lands its front foot where its hip will be 0.25 m
behind it at release, and lets go at 1.09 to 1.10 times its height (elite bowlers: 1.13 ± 0.04). Nothing in the app
is tuned to the figure's arm length or to how far over its front foot it gets; those come from real people.

**A larger pose model was tested and not taken.** RTMPose-l at 384×288 (four to five times the work of the
RTMPose-m at 256×192 the app ships) was run on 281 frames of the rendered deliveries with the true joints known:
wrist 1.1 cm against 1.3 cm (median), ankle 1.9 against 3.1, heel 2.8 against 3.5. The pose model is not what
limits the measurements; the rules that use it were. The app keeps its model, and its speed.

**What the loop found and fixed** (before → after, against the rendered deliveries unless said):

| What was wrong | Why | Before → after |
|---|---|---|
| A 25 fps broadcast-style clip read as a left-armer, release 8 frames early | The scan had settled on the front arm's rise before the delivery, and the bowling arm's own up-and-over scored a little under the bar for moving the window: at 25 fps the fall after the top is three frames long. The window now moves to a clear up-and-over when its own stretch holds none | Wrong arm, −8 frames → right arm, 0 frames. No change on the 23 real clips checked by eye |
| Front heel 9 cm (up to 21) too near the camera, stride short by as much | The front foot was placed by its toes as well as its heel, and from above and behind the toes of a flat foot read 10 to 20 cm short. Only the back foot (which can be up on its toes) is read that way now | Front heel 8.8 → 3.7 cm; stride 10.2 → 5.0 cm (camera known exactly) |
| Release height 5 cm high whatever the frame rate | It was the shoulder plus an arm's length taken from the bowler's height: right for an average arm only. It is now read off the frames (the hand's height over the shoulder in three frames is A·cos of the turn, which gives the top with no arm length assumed) and weighed against the arm-length reading by how sure each is: at 50 fps and more the frames decide, at 25 fps the arm does unless a frame fell at the top | With the plane the hand is on known, 59 cases at 20 to 120 fps: 4.2 → 3.4 cm from the truth on average (worst 6.8 and 8.0); the hand as one frame caught it was up to 8.7 cm out. On a real 30 fps broadcast clip the frames alone would have put the top 10 cm higher than the arm's length allows, which is why the two are weighed |
| The release moment late by 14 ms at 120 fps, 9 ms at 60 | The joints are smoothed in time for everything else, and smoothing flattens and delays the top of a fast arm; one misread wrist near the top was smeared over its neighbours. The release is now measured from the elbow and wrist as each frame showed them, and a one-frame misreading of an arm joint is mended before smoothing (50 fps and above) | 14 → 3 ms at 120 fps; 8.6 → 4.6 ms (rms) at 50 to 60 fps. It also put right a 120 fps synthetic clip from behind that had been read as filmed from in front, 30 frames out |
| No ball found on a 60 fps phone clip | The frames before the release (the bowler running in, ball in hand) were linked into the same chains as the flight, and the twelve longest chains were all the run-up. Chains are now linked from the release on first; and a ball's chain and its shadow's are joined at the first and last places they meet as well as the closest | Not found → 132 km/h (128), length within 8 cm |
| Ball speed 9% high and the pitching spot 61 cm out on a 120 fps phone clip | From 10 m behind at 720p the far creases are a fifth of a pixel thick, and the far corners of the crease pattern were guesses. The batter's stumps are seen: their top (not their foot, which reads 3 to 17 px out among shadow and paint) now stands for the far end whenever the far creases are under half a pixel thick | 148 → 143 km/h (140); −61 → −15 cm |
| The ball "not found" on a busy or slow device | The search for a flight stopped after three seconds on the clock. A real flight is found in the first five to eight tries; the limit is now a number of tries, the same on a phone as on a laptop | Two clips lost under load → found |
| A spinner "measured" letting go at 1.48 m on a county-ground clip | Two wrong pairs of stump-like shapes in one frame agreed with each other. Answers from stumps alone must now agree across different frames, and on where the camera is | False measurement → correctly not measured |
| The ball not looked for on two of four broadcast clips with a speed gun reading, and 13.6% fast on a third | With the batter in front of his stumps the far end had nothing to fix it, and a camera worked out from the bowler's end alone is unsure how far away it stands: its four corners a pixel out move the far crease a metre (simulated: 65 to 120 cm). The far popping crease is now looked for where that camera expects it, a pale line with a batter and a keeper standing on part of it, and its height in the picture settles the distance | Far end 67 to 82 cm → 8 to 12 cm (rendered, corners nudged a pixel). The pace ball's pitching spot 8.98 → 9.20 m (9.22 when its creases were marked by hand), its speed 151 → 148 km/h against the gun's 133 |
| The pitch slow to find, or missed, on broadcast clips where the bowler and umpire stand on the creases | A camera that moves had no bowler-free picture. Its frames are now laid over the release frame by their measured zoom and shift, and the middle value of each pixel taken with the bowler's box left out, as on a tripod; that picture is used for the bowler's end | One gun-timed clip: found in 7 s where it took 13; the other clips unchanged |
| A fast bowler's ball never tried among a thousand moving things | The stretches of chain were tried longest first, sixty at most; a pace ball at 25 fps is eleven frames long. Those that begin at the bowling hand within a few frames of the release now go first | Balls kept on real broadcast clips: 2 → 6 |
| The bowler's height 10 to 15 cm short from a tripod at chest height close behind, and 4 cm tall on a broadcast clip | The head was read at the distance of the foot being left behind. The hips are a short step ahead of that foot and a running bowler's head a little ahead of the hips, a quarter of the bowler's height in all: from a close, low camera that makes the bowler smaller, from a high one taller. The head is now read where it is, and 2.5% allowed for a runner riding under standing height | Rendered deliveries: worst 14.6 → 6.4 cm, and the same few centimetres short from every camera (the figure runs in more crouched than a person). Bumrah, 1.78 m: 1.82 → 1.80 |
| Release height from the arm 4 to 14 cm high from a high camera | How far in front of the front foot the hand is cannot be seen from behind, and a high camera turns each 10 cm of that into 2 cm of height. Once the ball is tracked its own first sightings say more: the flight's start is now the release height shown | 6.4 → 3.8 cm on average; worst 13.8 → 6.2 |

**Where that leaves it, hands off in Chrome** (the twelve rendered deliveries; nothing marked, nothing entered):

| Camera, frame rate, bowler | Pitch found in | Release height, m (true) | Front heel, cm from true | Stride, m (true) | Ball, km/h (true) | Pitched: length / line, cm from true |
|---|---|---|---|---|---|---|
| Phone on a tall tripod, 720p, 60 fps, 1.80 m bowler | 3 s | 2.03 (1.99) | +2 | 1.61 (1.62) | 132 ± 4 (128) | +8 / +0 |
| Phone on a tall tripod, 720p, 30 fps, 1.65 m bowler | 3 s | 1.85 (1.80) | +7 | 1.57 (1.63) | 111 ± 4 (110) | +12 / +0 |
| Phone on a tall tripod, 720p, 120 fps, 1.95 m bowler | 4 s | 2.18 (2.16) | -7 | 1.83 (1.68) | 143 ± 5 (140) | -15 / -0 |
| Phone behind the umpire, 1080p, 60 fps, 1.80 m bowler | 5 s | 2.01 (1.99) | -3 | 1.68 (1.62) | 127 ± 4 (128) | +12 / -1 |
| Phone behind the umpire, 1080p, 30 fps, 1.70 m bowler | 4 s | 1.88 (1.85) | +4 | 1.65 (1.65) | 118 ± 4 (118) | +14 / -1 |
| Phone behind the umpire, 1080p, 60 fps, 1.90 m bowler | 5 s | 2.13 (2.09) | -1 | 1.68 (1.66) | 133 ± 4 (135) | +20 / +0 |
| Tripod at chest height, 1080p, 60 fps, 1.80 m bowler | 5 s | 2.02 (1.99) | +3 | 1.73 (1.62) | far end out of the picture: not looked for |  |
| Tripod at chest height, 1080p, 30 fps, 1.70 m bowler | 5 s | 1.89 (1.85) | +4 | 1.63 (1.65) | far end out of the picture: not looked for |  |
| Tripod at chest height, 1080p, 60 fps, 1.92 m bowler | 5 s | 2.15 (2.12) | +3 | 1.67 (1.67) | far end out of the picture: not looked for |  |
| Broadcast gantry, zooming, 50 fps, 1.80 m bowler | 6 s | 2.02 (1.98) | +10 | 1.56 (1.63) | 128 ± 3 (128) | +3 / +1 |
| Broadcast gantry, zooming, 25 fps, 1.90 m bowler | 5 s | 2.12 (2.06) | +8 | 1.82 (1.69) | 143 ± 5 (140) | +3 / +1 |
| Broadcast gantry, zooming, 30 fps, 1.75 m bowler | 5 s | 1.96 (1.91) | +12 | 1.59 (1.66) | 139 ± 4 (136) | +2 / +1 |

Pitch found on 12 of 12 in 3 to 6 s. Mean error (worst): release height 3.8 cm (6.1), from the arm alone 6.3 (13.5); front heel 5.3 cm (11.8); stride 5.9 cm (14.8); ball speed 1.5% (3.3) on 9 balls; pitching length 9.9 cm (20.0); line 0.7 cm (1.5).

**Against the speed gun.** Four of the international clips end on the broadcaster's speed graphic. Hands off, in
Chrome, with nothing marked: 81 ± 2 km/h against the gun's 80.9 (+0.6%), 80 ± 6 against 82.2 (−2.7%), 87 ± 3
against 91.6 (−5.3%), and for the one fast bowler 148 ± 6 against 133.0 (+11.0%): 4.9% out on average. When these
same clips had their creases marked by hand (§9f) the average was 6.9%. The pace ball is the hard one: at 25 frames
a second it is seen twelve times, and a release moment known to half a frame is 7% of its flight to the pitch. Its ±
was too small for that; the speed's range is now never tighter than the release moment allows (half a frame, or 6 ms
at high frame rates, against the time the ball was followed for), which makes it 147 ± 11 and leaves all four balls
within 1.5 of their own ranges. Spinners and clips at 50 fps and more are unchanged by it.

**What still limits it.** Three things, none of them the pose model. *How far in front of the front foot the ball
is let go* is not visible from behind: the app assumes the hand above the front ankle (what the three real side-on
bowlers show, give or take 20 cm), and a high camera turns each 10 cm of that into about 2 cm of release height and
0.6% of ball speed. *The release moment* is known to about 5 ms at 60 fps, which is 0.2 m of flight for a fast ball.
*The far end* from a phone at 720p is one pixel to 23 cm at the far crease. The stated ± on each figure carries
these; the truth sat inside the stated range for the speed on all nine balls.

**Speed.** The models now start loading the moment a clip is chosen (and on opening the app, once they are in the
browser's store), instead of when Analyse is pressed, so on a return visit the wait for them is no longer part of
the analysis: measured on the test laptop, the step that waited for the models took 28.5 s on a first visit and 0.2 s
on a return one, and the bundled 60 fps nets clip then takes 20 s (8.7 s of it the people-finding model, which
only accepts a square picture and so spends nearly half its work on padding; 4.7 s the joints; 2.1 s the 3D estimate). A faster scan was also built (people looked for in about thirty frames of each real second, the bowler placed in the frames between from the scanned ones either side) and scored the same way on 22 clips filmed at 50 frames a second and more. Side-on it changed nothing: the key moments were the same frame on ten clips and no measurement moved by more than 0.6. From behind it moved the key moments by a frame or two on six of seven rendered deliveries, turned one 120 fps synthetic clip into a front-on reading eleven frames out, and put the release of the real 100 fps net clip three frames outside what the eye sees. It stays off: about a fifth of the analysis time is not worth a wrong frame.

## 9m. The non-bowling arm when the body hides it (2026-11-24)

**What was measured.** The 12 rendered deliveries and 8 of the plain bench clips have an exact answer for every
joint in every frame, and for whether each joint is hidden behind another part of the body (the body's own surface
lies between the joint and the camera). The app's joints were scored against that, over the delivery, from just
before the back foot lands to the end of the follow-through. Tool: `frontend/_local/loop/armtruth.py` (truth) and
`armhid.test.ts` (score). There is no joint-by-joint truth for real video; real clips were checked by eye only.

**Before.** Non-bowling arm, error in cm at the bowler, typical / worst tenth of frames:

| | Seen | Hidden by the body |
|---|---|---|
| Elbow, from behind | 3.1 / 14.2 | 12.6 / 16.6 |
| Wrist, from behind | 1.6 / 4.4 | 4.8 / 16.3 |
| Elbow, side-on | 3.4 / 22.4 | 4.4 / 5.4 |
| Wrist, side-on | 1.0 / 64.1 | 10.5 / 25.0 |

The model says when it has lost a joint: a wrist it gives under 0.5 confidence is typically 15 to 70 cm out, one over
0.8 is 1 to 2 cm out. Side-on, in the follow-through, a lost wrist was put on the bowling arm's wrist. Nothing used
that confidence, and the overlay drew a lost arm like a seen one.

**What changed.** For the non-bowling arm only (the bowling arm and the release are read exactly as before):

- an elbow or wrist the model gives under 0.55 for a short stretch (up to 0.12 s) is not believed. It is carried in a
  straight line, relative to the shoulder, from where it was last seen to where it is next seen;
- a lost wrist that keeps landing on the other arm's wrist is held as last seen, however long the loss;
- the 3D figure's arm is fitted to the carried joints on those frames, not to the misreading;
- the overlay draws the arm dashed wherever it was carried or the model was unsure of it (under 0.55).

**After.** Same clips, same measure:

| | Hidden, before | Hidden, after |
|---|---|---|
| Wrist, from behind | 4.8 / 16.3 | 4.4 / 7.8 |
| Wrist, side-on | 10.5 / 25.0 | 10.6 / 19.4 |
| Wrist, side-on, seen again after a loss | 1.0 / 64.1 | 1.0 / 11.1 |
| Elbow, from behind | 12.6 / 16.6 | 12.6 / 16.6 (no change) |
| 3D elbow bend, from behind (degrees) | 60 / 124 | 44 / 130 |
| 3D forearm direction, side-on, seen again after a loss (degrees) | 8 / 98 | 8 / 47 |

Nothing else moved: on the 48-clip scorecard (events, release, feet, height, ball) the only numbers that changed are
the non-bowling wrist's.

**What was tried and not kept.**

- *Believing nothing under 0.75, for any length of time.* Best on the rendered clips (hidden wrist 16 → 7 cm from
  behind and 25 → 12 cm side-on). On real footage the model's confidence runs lower, and on two county clips this
  replaced good joints with a straight line for a third of a second or more: clearly worse by eye. The shipped rule
  touches 0 to 5 frames of a real delivery, never more than 0.13 s at a stretch.
- *Turning the arm about the shoulder across the loss* (rather than a straight line): right side-on, wrong from
  behind, where the arm's swing is seen edge-on and its picture is a straight line.
- *The elbow put half-way along a straight arm.* Helps the hidden frames, hurts the seen ones; applied only where the
  elbow sits impossibly along the line it changes almost nothing.
- *A depth rule* (a joint lost inside the trunk's outline is behind the trunk): no measurable effect.

**Still not right.**

- From behind the hidden elbow is 11 to 17 cm out and the model is confident of it, so nothing flags it. It sits
  about 12 cm low while the arm points at or away from the camera.
- The 3D arm from behind is poor even when seen (upper arm 24 degrees out, forearm 34): depth from one camera.
- All of this is measured on a plain rendered figure, where an arm and the trunk are the same colour. On real video
  the change is small and was judged by eye only; it has not been measured.

## 9n. The arms, tested on real footage by blind judges; what was undone (2026-11-24)

Section 9m scored the arms against rendered deliveries only. This section is what happened when the same changes,
and several larger ones, were put in front of real footage.

**A different pose model does not fix the hidden elbow.** Nine models from three families were run on the rendered
deliveries, all with exact truth, hidden non-bowling elbow from behind, median error:

| Model | Hidden elbow | Cost against the app's model |
|---|---|---|
| RTMPose-m 256 (the app's) | 12.6 cm | 1 |
| RTMPose-l 384 | 11.1 | 3x |
| RTMPose-x 384 | 8.4 | 4x, 200 MB |
| DWPose-l 384 | 12.8 | 3x |
| RTMW-x 256 / 384 (whole body) | 15.3 / 10.1 | 3x / 5x, 230 MB |
| ViTPose base, ViTPose+ base | 11.1, 10.6 | 2x to 3x |
| ViTPose+ large (1.2 GB, not for a browser) | 8.8 | 9x |

All put the elbow low by the same 8 to 12 cm, the figure dressed as a player or plain. The larger models gain on
some joints and lose on others (RTMPose-x: hidden bowling elbow 6.1 to 7.8 cm). No single frame shows a joint that
is behind the body. Three rules from the arm's own geometry (the 3D skeleton's fit, the reach of the two bones,
several crops and turns of the same frame) moved nothing either.

**A model built for it: the arm tracer.** A small network that reads all the joints through the delivery and corrects
the elbows and wrists, trained on 1200 rendered deliveries of varied style, build, kit and camera
(`backend/tools/synth_arms.py`, `frontend/_local/loop/armnet/train.py`, `frontend/src/engine/armnet.ts`). On 100
rendered deliveries it had not seen: hidden wrist from behind 8.5 to 5.3 cm, hidden elbow 5.7 to 4.9, side-on hidden
wrist 14.9 to 9.2, and the worst tenth roughly halved. On the original truth clips the hidden elbow went from 12.6
to 6.6 cm.

**On real footage it fails, and so did the rule of 9m.** Three independent checks:

- *A large referee model* (ViTPose+ large) on the 39 real clips, where it is sure of a joint: the first tracer moved
  such joints more than 5 cm away on 30% of frames. Retrained to leave seen joints alone, with 26 real clips in the
  training, it did no harm there (worse on 1%, better on 1%) but then changed nothing on the truth clips either.
- *Blind judging by eye.* Real frames where two methods put a joint more than 4 to 5 cm apart, the two points
  lettered A and B at random, judged by vision models that did not know which was which (Fable, then Opus):

| Compared with the plain pose model | Frames | Judges preferred the pose model | Preferred the new method | Same or cannot tell |
|---|---|---|---|---|
| Arm tracer (Fable judges, confident picks) | 82 | 23 | 12 | 47 |
| Arm tracer, close-ups left out (Opus judges, confident picks) | 74 | 11 | 6 | 57 |
| The carried-across rule of 9m (Opus judges, confident picks) | 79 | 25 | 7 | 47 |

So wherever a judge can see the joint, the pose model's own point is the better one, even when the model was unsure
of it. The gains on rendered clips came from learning how the rendered figure moves, not how bowlers move.

**What was done about it.**

- The carried-across rule of 9m is off: the app no longer moves arm joints. The tracer is not shipped.
- The overlay says what it does not know instead: an arm the model is unsure of (under 0.55), or a bowling arm that
  has shrunk to a stub at the shoulder, is drawn dashed; nothing is drawn to a joint outside the picture or one the
  model did not see (close-ups used to get legs drawn along the bottom edge).
- A clip that is not a delivery (no hand a fifth of the body above the shoulder, no stride) now gets a warning. It
  flags 2 of the 68 test clips, both people standing or walking.

**The whole pipeline rated by eye** (five raters, one picture per real clip with the skeleton at each event):

- First rating: 6.3 out of 10 over 39 clips. Three clips were not deliveries at all (2 out of 10 each). Close-ups
  had invented legs. Hidden arms and arms just after release were drawn as if seen. Foot landings were judged early
  or late on about a quarter of the clips; the release frame was judged right nearly everywhere it could be seen.
- Second rating, with the display above (different raters, so compare the pattern, not the decimal): 6.4 out of 10.
  The two clips now warned as not a delivery went from 2 to 5 and 6; close-up legs are no longer invented. Still
  wrong: one non-delivery not caught (a man shaking out a jumper); legs drawn through a broadcast scoreboard;
  a hidden bowling arm drawn solid as a bent arm on the body on about six clips (the model is confident there, so
  nothing marks it); front-foot landing called early on about seven clips, mostly broadcast from behind.
- The raters called one warning false three times: "may have followed the wrong person", on nets clips at 60 to
  100 frames a second with the skeleton on the bowler throughout. Its bar is raised from 4500 to 7000 degrees a second.

**What this means for accuracy.** The arm joints the camera can see are good (2 cm from the referee model, typically).
The ones it cannot see cannot be measured on real footage by anything here, and every attempt to guess them made
the seen ones worse. The honest limit from one camera is to draw them as estimates. Getting them right needs a second
camera, side-on, on the same delivery; or real bowling footage with measured joints to train on, which does not
exist here.

## 9o. Foot landings against frames labelled by eye on real clips (2026-11-24)

The raters of 9n thought the foot landings early or late on a quarter of the clips. So the true frames were labelled:
for each of 29 real clips with the feet in the picture, eleven consecutive frames round the app's own landing frame,
numbered, the app's frame at a random place among them, and a vision model (Opus) asked for the first frame the foot
touches the ground. Done twice, by separate labellers on differently shuffled strips. The two agreed to a frame on 16
of 20 front-foot landings and 16 of 18 back-foot landings; those are used, the truth being their mean. All these
clips are at 24 to 30 frames a second, so a frame is 33 to 42 ms. Tools: `frontend/_local/loop/armnet/footsheets.py`,
`footeval.py`.

| | App minus labelled, median | Typical error | Within 40 ms | Later / earlier than labelled |
|---|---|---|---|---|
| Front-foot landing | 0 ms | 34 ms | 13 of 16 | 5 / 7 |
| Back-foot landing, before | +55 ms | 68 ms | 5 of 16 | 14 / 2 |
| Back-foot landing, after | 0 ms | 44 ms | 10 of 16 | 7 / 6 |

**What was wrong.** The app times a landing by when the ankle stops moving. The front foot lands on the heel and
stops at once. The back foot lands on the toe or its outside edge and rolls flat, so it stops about 55 ms after it
first touches.

**What changed.** At under 45 frames a second the back-foot contact is put 55 ms before the foot stops (one frame at
25, two at 30). The frame the foot stops is kept beside it (`events.bfc.settled`) and is what the on-pitch
measurement uses for where the foot is, so no measured position changed (scorecard: the only differences are the
back-foot event on two rendered clips, whose figure's foot stops the instant it lands).

**Limits.** Sixteen clips, labelled by a vision model, not by a person with a frame-by-frame viewer; a label is good
to about a frame. Nothing is known yet at 50 frames a second and over, where the change is not applied.

## 9p. A larger pose model, chosen by blind test on real footage (2026-11-25)

**How the skeleton was audited.** For each of 39 real clips, nine frames from before back-foot landing to the end of
the follow-through, each as a clean crop beside the same crop with the app's skeleton, left limbs one colour and
right the other. Four vision models (Opus) marked every arm, leg and trunk in every frame: right, misplaced, on the
opposite limb, on something that is not the limb, or cannot tell. Tools: `frontend/_local/loop/armnet/stripsheets.py`,
`audit_prompt2.txt`, `tally.py`.

| Skeleton from | Limbs drawn right | Arms wrong | Legs wrong | Trunk wrong |
|---|---|---|---|---|
| RTMPose-m 256 (the app until now) | 92.2% of 1559 | 37 | 67 | 18 |
| ViTPose+ large (1.2 GB, not for a browser), same rules | 94.4% | 31 | 53 | 6 |
| RTMPose-l 384, in the app in Chrome | 93.5% of 1567 | 43 | 46 | 13 |

Different judges rated each row, so the totals are good to about a point. Most of what is wrong is legs after the
release (left and right exchanged as the back leg kicks up, both legs on one foot, legs drawn onto a score graphic).

**The blind test.** Every audited frame where two models put a limb joint more than 15% of the trunk apart, the two
skeletons lettered A and B at random, judged without knowing which was which (`absheets.py`, `abscore.py`):

| Against RTMPose-m | Frames | Preferred the larger | Preferred RTMPose-m | Same |
|---|---|---|---|---|
| RTMPose-l 384 (113 MB) | 171 | 49 (21 sure) | 28 (12 sure) | 94 |
| RTMPose-x 384 (200 MB) | 170 | 53 (14 sure) | 28 (13 sure) | 89 |

RTMPose-l is as good as -x at half the size, so the app now uses RTMPose-l at 384x288 (the official OpenMMLab
Halpe26 export, Apache-2.0). The first download is 170 MB instead of 110. Analysis time in Chrome on six clips is no
longer than before (28 to 181 s against 43 to 181 s).

**Against the rendered deliveries with exact truth** (12 clips, mean absolute error):

| | RTMPose-m | RTMPose-l |
|---|---|---|
| Bowling wrist, worst frame of three clips | 27, 34, 38 cm | 4.5, 9, 11 cm |
| Ankles, typical | 3 cm | 1.5 to 2 cm |
| Front foot along the pitch | 3.7 cm | 2.2 cm |
| Stride | 5.0 cm | 4.0 cm |
| Bowler's height | 3.9 cm | 2.9 cm |
| Release height | 6.2 cm | 6.0 cm |
| Back foot along the pitch | 3.7 cm | 3.6 cm |
| Release across the pitch | 1.6 cm | 2.1 cm |

**The rules had learnt the smaller model's mistakes.** With the better joints the bowling arm was called wrong on
three clips and the release on four. What was found and changed:

- *Which arm bowls.* The speed cues leaned on misread wrists: the smaller model's bowling wrist jumped about, which
  made that arm look faster than it is. Read accurately, the front arm of a bowler seen from behind is often as fast.
  Now, when one arm plainly goes up and over (a rise and fall of 2.7 arm lengths or more) and the other plainly does
  not (1.5 less), that settles it.
- *A spinner's front arm.* When both arms go over the top a third of a second apart the first was taken as the
  bowling arm. Not when the first went over at under 0.4 of the second's speed: that is the front arm reaching up.
- *Wrist height at 120 frames a second.* The arm's length in the picture was averaged over nine frames, 0.075 s at
  120 fps. An elbow hidden behind the head for that long halved the measured lift through the whole rise and put the
  release 58 ms late. It is now averaged over 0.3 s at any frame rate.
- *The truth was wrong on one clip* (parry, a left-arm spinner). The old answer, right arm and release at frame 283,
  came from one misread wrist frame; the release is at 291 and the right arm at 283 is the front arm reaching up.

Hand-checked real clips (23) after the changes: RTMPose-l fails 2 (ipl04, a 17-frame close-up whose analysis window
is cut before the release; ipl11, which failed before too); RTMPose-m with the same rules fails 1. Rendered clips: the
release is within two frames on all but the 120 fps one (+3 frames, 25 ms, where the wrist sits at full height for
0.13 s and the release is near the start of that).

**Also changed.** A leg the model is unsure of (under 0.5 at the knee or ankle) is drawn dashed: in the first audit
that marked half the legs drawn in the wrong place and one in twenty of the right ones.

**Still wrong.** Left and right exchanged for a few frames after the release on about six clips; legs drawn solid on
a score graphic when the model is confident; ipl04's window. The 1.2 GB model is better again on the trunk and on
exchanges, so there is more to gain from a model that size if one ever fits a browser.

## 9q. After the larger model: the bench it had not been run on, and four fixes (2026-11-25)

Section 9p was shipped without re-scoring the plain bench clips (11 side-on, 6 from behind, exact joint angles and
3D joints). Run afterwards, they showed what the truth clips of 9p could not:

- **One clip from behind at 120 fps read as front-on, release 83 ms early.** With the bowling arm given by the user,
  the labels are mirrored when the cues say the other arm bowls; that test still leaned on the speed cues of 9p.
  A clear up-and-over of the other arm now mirrors them too. `frontend/_local/loop/rescore.sh` now scores the bench
  with every change.
- **The 3D body from behind was a mirror image.** When the detector takes the back for the front, the joints were
  relabelled left for right but left where the lifter put them in depth, which is the body's reflection. It is now
  turned round in depth as well. 3D joints from behind against the rendered body: 265 mm to 190 mm (side-on, where no
  mirroring happens, is unchanged at about 85 mm). Lifting the relabelled joints afresh was no better (198 mm): the
  lifter itself, a general model that has never seen bowling, puts the bowling wrist 35 cm out from behind.
- **Front-knee angle at landing, side-on:** 3.6 degrees out with the smaller pose model, 7.6 with the larger, both
  reading the knee straighter than the rendered body's joint centres. This is one or two pixels of where a model
  puts "the knee" on a rendered mannequin, and there is no measured knee on real footage to say which is nearer on
  people. Stride (2.7 to 1.6 points of height) and the timings improved; release height side-on worsened (6.5 to
  9.8 points). Not changed; noted.

Two more from the audits of real clips (two independent sets of four judges on the output of 9p: 92.9% and 90.3% of
limbs right, agreeing that a limb was wrong on 61 of 1548):

- **The analysis window ended on a one-frame dip in confidence**, before the release on two broadcast close-ups
  (ipl04, and ipl11 where the old window also ended early). It now ends only where the body's confidence is under
  0.55 of the clip's own level for two frames running, or the camera has zoomed in hard.
- **Arms exchanged in a close-up.** The repair of left/right exchanges checks the arms against the hips; with the
  hips out of the picture it relabelled five frames of one close-up wrongly. A run of four frames or more is now left
  as the detector gave it when the hips are not seen.

A hand-checked answer was wrong again: ipl11's release is at frame 17 (the frames show the arm vertical there); the
24 to 26 on file was the other arm swinging up afterwards. With that corrected the larger model has no miss on the
23 hand-checked real clips (release within a frame, arm right), the smaller one 1.

**Tried and not kept:** undoing leg exchanges after the release by carrying each ankle on at its own speed through
the frames where the two meet. On the frames two judges agreed were exchanged it put right 2 and exchanged 10 that
both had called right.

## 9r. A 3D lifter trained on bowling (2026-12-10)

The lifter (MotionBERT-Lite) was trained on everyday movement filmed mostly from the front. A fast bowler seen from
behind, arm over the head and trunk bent sideways, is outside what it learned: rendered deliveries from behind came
out 190 mm from the truth per joint, and on real clips the body was often folded or flattened in depth.

It was fine-tuned on bowling: 1600 rendered deliveries with exact 3D joints (`backend/tools/synth_lift3d.py`, every
camera side, the 2D joints as the app's own pose model reads them) and 5600 more deliveries of joints alone with varied
bodies, actions and cameras. The left/right labels it is given carry which way the bowler faces, so when stage B finds
the detector took the back for the front, stage A's second lift under the other labels (`X_alt`) is used as it stands.

| | before | after |
|---|---|---|
| Rendered deliveries it never saw, per joint after alignment | 126 mm | 36 mm |
| Bench, from behind (17 separate rendered clips, through the whole app) | 189 mm | 108 mm |
| Bench, from the side | 86 mm | 76 mm |
| Real clips, blind side-and-top views, 41 clips each judged twice | preferred 5 times | preferred 67 times (10 no difference) |

By view on real clips: from behind 32 to 3, from in front 26 to 1, from the side 9 to 1 with 6 no difference. One clip
(bumrah) was better before by both judges. Events, arm calls and the pitch measurements did not change (the same
dumps, replayed). The int8 file the browser runs scores as the float model does (108.2 against 107.3 mm from behind).
Stride length from the side on the bench went from 1.6 to 2.4 % of height; nothing else moved.

The judges saw stick figures from the side and from above next to the video frames, without knowing which lifter
drew which (`frontend/_local/loop/lift/sidesheets.py`); what they reward is a believable body that agrees with the
video, not millimetres. The millimetres are from rendered clips only: there is no 3D truth for real footage here.

## 9s. Tracking a spell (2026-12-10)

Nothing in how a ball is measured changed; what changed is how much has to be marked for the second ball onwards.

- **The same pitch for the next ball.** A delivery whose pitch is marked is offered to any other clip of the same
  session with the same picture shape ("Use the same pitch"); deliveries cut from one video take it without asking.
  The marks are copied as they are and drawn over the new clip, so a phone that has moved shows at once: the blue lines
  no longer sit on the creases. Nothing checks this automatically.
- **No creases (net matting, a worn pitch).** The ball tracker now falls back to four taps, the foot and the top of the
  middle stump at each end, the camera that "On the pitch" already used. On the rendered test ball, with the four
  points placed to the pixel:

| | Camera from the creases | Camera from the two stumps alone |
|---|---|---|
| Speed out of the hand | 130.9 ± 3.9 km/h | 135.5 ± 4.4 km/h |
| Pitched | 6.85 m ± 13 cm, 21 cm to the off side | 6.60 m ± 21 cm, 19 cm to the off side |
| At the stumps | 63 cm up, hitting | 60 cm up, hitting |
| Camera | 2.6 m up, 8 m behind, 8° down | the same to the figures shown |

  One clip, and a finger is less exact than a pixel: expect a few km/h and a few tens of centimetres of length more
  doubt than with creases. The tracker says so on the screen and each figure keeps its own ±.
- **At the stumps and at release.** The player page draws every tracked ball where it passed the batter's stumps and
  where it left the hand, both from the bowler's end with a right-hander's off side on the left, the same way round as
  the pitch map. The single-delivery stumps picture was drawn mirrored against its own caption until this date.
  "How repeatable the release is" is the plain spread of the measured release points (under 6 cm: very repeatable;
  under 12: fairly); measuring error widens it, so the bowler is at least as repeatable as it says.
- **The live site, end to end.** One club clip analysed hands off on seamly-cricket.vercel.app in headless Chrome
  (models from the CDN, nothing cached): the view, the arm and all five key frames matched the offline run exactly.

### The rest of a spell with no help

Once one delivery has its pitch marked, the pitch map offers to track the others filmed from the same spot in one
tap. Each uses that delivery's camera (the same video; or the same bowler, session, picture shape and view, with the
marks sitting within 4 px of their camera; or, with none to borrow, the pitch found in the clip itself when both
wickets were found), is skipped when the clip itself is in doubt, starts from its own
release (the one measured on the pitch when the clip has it), and is kept only under the rule of the first automatic
track: six sightings or more, a fit within 2.5 px (more on a larger picture), 55 to 165 km/h, and a stated doubt under
15% of the speed. Anything else is left for taps. What is kept is marked unchecked (dashed on the map) until someone
opens it.

Where the clip has no release measured on the pitch yet, it is measured first (on the borrowed pitch, or the one found
in the clip), as the page does when a clip from behind opens: the ball then starts from a measured point.

One check with a known answer: a second delivery made from the rendered test ball's own video, tracked with no help
on the first one's pitch, gave 130.9 ± 3.9 km/h, 6.85 m and 21 cm outside off; so did both deliveries with no pitch
marked anywhere. The same ball marked and checked by hand gives 130.9 ± 3.9 km/h, 6.85 m and 21 cm. It was rendered at
a true 128 km/h, so all are 2.3% fast, inside their own stated ±. (Without the release measured first the unaided
figure was 133.3 ± 4.1: that step is worth about 2 km/h here.)
Against the speed gun (four broadcast deliveries, private clips, put under one player with nothing marked and
"Track all" pressed, 2026-12-10): 139.6 ± 10.5 km/h against the gun's 133.0 (+4.9%), 78.8 ± 2.6 against 80.9 (−2.6%),
86.7 ± 3.2 against 91.6 (−5.3%), and 68.5 ± 4.8 against 82.2 (−16.7%). The last had only the bowler's end found, and
is outside its own range: with only the bowler's end found the ball is no longer followed with no help at all, in bulk
or when a single clip opens (it used to be, when that end was found finely); "Track the ball" with taps is still there.
The first run of this check borrowed one clip's pitch for another filmed by a different camera (162 km/h against
133): a pitch from another video is now borrowed only when the two pictures line up as two frames of one clip do.

Not tested: real spells of several balls from one fixed phone (none with a known speed is at hand), and a phone that
is nudged between balls, which this cannot notice on its own; the lines drawn over the frame in the tracker show it.

## 9t. A wrong bowling arm on a phone clip from behind, and an arm drawn where there is none (2026-12-23)

A 478 x 850, 30 fps phone clip from behind (bowler about 100 px tall, right-arm, release at frame 60) came out as a
left-arm bowler with every event some ten frames late. The joints were right; two rules were not.

- **The swing that began before the window.** `upswings` needed the low point of the arm's rise inside the search
  window. The window opened a few frames late, the bowling arm's swing was dropped, and the non-bowling arm swinging
  up in the follow-through was taken for the delivery. A swing whose top is in the window now counts wherever its
  rise began.
- **One hand read twice.** For one frame the hidden left wrist was put on the right wrist (2 px apart), which scored
  as a left-arm swing. A top where both wrists are within a fifth of an arm's length of each other counts for half.

After: right arm, back foot 47, front foot 56, release 60, which is what the frames show. The stored stage-A output of
68 clips gives the same arm, view and events as before on every clip.

**An arm the model draws over the background** (`engine/limbseen.ts`). At release the non-bowling arm was behind the
body, and the pose model drew it out to the side over the netting with a confidence of 0.65 to 0.8, so nothing that
goes by confidence can catch it. The picture can: a dozen whole frames are kept from across the clip, and a limb whose
pixels match what those frames show at the same place, in frames where the bowler is elsewhere, is not there. Patches
are matched within a few pixels (a hand-held phone drifts), and the bar for "matches" is set per frame from plain
background beside the bowler. Three in four points of the forearm on background, for at least 0.05 s, and the wrist is
put at the hip and the frame drawn as an estimate (`arm_tucked`). Only the non-bowling arm is touched.

- On the clip above it tucks the arm on frames 59 to 61 (and 53), where the frames show no arm over the netting.
- On nine other real clips (side, front and behind; 60 fps nets, broadcast, a stock clip) it tucks nothing.
- It measures nothing where the background is too unlike itself between frames (a crowd, moving leaves), and nothing
  for a limb drawn over the bowler's own path. It says an arm is not where it was drawn; it does not find where it is.

## 9u. The bowling arm, the other arm and the key moments, measured on 93 clips (2026-12-23)

Thirteen agents audited the arm decision, the non-bowling arm, the key moments and low-quality video, two wrote
fixes, one reviewed the code and three judged before against after blind. Measured on stage B replayed over stored
model output: 68 clips, 10 fresh full-quality browser runs, 15 clips squeezed to WhatsApp quality (478 px).

**Which arm bowls** (`decideBowlingArm`, switches in `ARM_RULES`).

| | Before | After |
|---|---|---|
| Stored clips, wrong arm (65 with truth) | 6 | 5, all mirrored rendered figures |
| Right, but confidence under 0.5 | 12 | 5 |
| WhatsApp quality, wrong arm (15) | 4 | 0 |
| WhatsApp quality, release over 2 frames from full quality | 8 | 3 |

- An arm that is up and over again 0.35 to 0.8 s after its best top did not bowl (`came_back`): the front arm reaches
  up before the release and is flung up behind after it. When the bowling arm itself was never read, the release is
  put 0.43 of the way between those two tops and marked as an estimate (one clip, release 48 against 48 to 49 by eye).
- "Fast and high" scales both arms by the faster arm's speed; two swings as strong as each other abstain; a first
  swing plainly the stronger settles it; with no up-and-over to go by, the wrist that gets plainly higher votes.
- A wrist up or down for one frame only is put back between its neighbours for reading the swing (`mendWristSpikes`).
  **Only for reading the swing.** Drawn that way, five of five frames judged blind were worse (a raised arm folded
  down to the hip), so the joints drawn and measured stay as the model read them.
- **Which hand holds the ball, from the pixels: tried, not added.** Ball-coloured pixels round each wrist gave a vote
  on 6 of 38 clips (all right, thresholds tuned on those clips), never from behind (0 of 17), and at half size 7 right
  to 4 wrong. The ball is a few pixels across and usually hidden in the hand.

**Key moments.** Release confidence follows how much of a swing it was (a man lifting a sweater scored 0.95, now
0.44); the follow-through is looked for from 0.2 s after the release; a foot stop counts only where the ankle was seen;
the 90 fps "fastest just past the top" step only where the arm is seen to be fast at the top.

**The non-bowling arm** (`pose2d.armImplausible`, `limbseen.placeHidden`). By eye on 435 frames of 34 real clips the
arm was wrong on 42. A forearm over 1.6 times the clip's own, or a wrist read onto the bowling arm between landing and
release with the model the less sure of it, is flagged whatever the confidence. A short flagged stretch is carried
across from the believable frames either side; otherwise tucked. Lengths are measured against the bowler's size at
each frame (trunk, or 0.6 of the longer leg, median over 0.3 s): with one length for the whole clip, a bowler who
shrinks or grows in the picture had ordinary forearms flagged and a wrist three forearms out let through.

| | Before | After |
|---|---|---|
| Wrong frames drawn as a solid, seen arm (42) | 13 | 5 |
| Wrong frames moved to an estimate | 4 | 28 |
| Right frames moved (392) | 0 | 2 |
| Rendered clips, wrist error on moved frames | 62.7 cm | 31.3 cm |

The picture check (§9t) now compares colour, takes the lower quartile over witness frames, and refuses witnesses by
skeleton, not box: real arms reading as background 6 of 50 to 0 of 56, empty forearms caught 4 of 6 to 6 of 6.

**Blind, 150 pairs, three judges:** after 103, before 16, same 12, both wrong 17. Of the 16 losses, five were the
wrist mender in the drawing (now not drawn), one a size-scale misfire (fixed), four a batter analysed in place of the
bowler on one low-quality clip. Left: nets_behind 49, afg_b 12 and afg_h 16, where the flag is right or arguable and
the stand-in is no better than what the model drew; bumrah's follow-through, two frames, no truth.

**Not fixed.** The five mirrored rendered figures; low-quality eedy and et60 releases; a hidden arm's stand-in is an
estimate and is drawn as one. The flag rules' thresholds were chosen on the audited frames, so their score there is
in-sample.

## 9v. Every body measurement re-scored on the shipped build, and release height fixed (2026-12-23)

The error figures in the table at the top dated from October, two pose models and one 3D lifter ago. The 17 rendered
bowlers with every angle known (11 side-on, 6 from behind, 30 to 240 fps) were run through the shipped build in
Chrome, hands off, and their fresh model output kept so the rules can be replayed against truth in a minute
(`_local/loop/mine_bench.test.ts`, `benchscore.py`; the replay gives the browser's numbers exactly).

Side-on, mean absolute error (worst), 11 clips:

| Measurement | Before | After | Note |
|---|---|---|---|
| Release height, % of height | 9.8 (13.0) | 2.5 (4.1) | fixed, below |
| Front knee at landing | 7.6° (9.0°) | same | read too straight, see below |
| Front knee at release | 8.9° (14.1°) | same | read too straight |
| Back knee at back-foot landing | 1.8° (5.7°) | same | |
| Trunk lean at release | 4.3° (6.9°) | same | read 4° upright |
| Trunk flexion, landing to release | 1.4° (3.2°) | same | |
| Stride, % of height | 2.5 (7.7) | same | |
| Release frame | 1 ms (12 ms) | same | |
| Foot landings | 16 ms (33 ms), early | same | one frame at 60 fps |

From behind (5 clips read as from behind): side-bend 3.6° (6.2°); release height 8.9 points (12.8), unchanged.

**Release height, side-on.** The body's height in the picture was taken from the arm, front leg and trunk in the
five frames round the release, where the braced front leg and the arm are a little out of the picture's plane: 12%
short, so the hand read 10 points of height too high. Each bone is now taken at its second-longest reading from
back-foot landing to just after the release, and the leg is the longer of the two. The height that gives agrees with
the figure's nose-to-ankle height when upright (366 px against 364), which the rule does not use. From in front or
behind the bowler changes size through the stride, so nothing is changed there; taking the straighter leg did not help.

**A wrist lost at the release frame.** On a real club clip filmed side-on the model put the bowling wrist on the
elbow at the release frame (forearm 14 px for 76), and the release read 97% of height with the hand plainly above the
head. A forearm under 0.6 of its own length at release is now rebuilt along the upper arm's line (the arm is straight
at release). That clip reads 113%; two broadcast clips from behind go from 89 to 100 and 89 to 98; no rendered clip
changes.

**The front knee reads 8 to 14° too straight on the rendered figure, and this was not corrected.** Frame by frame the
back knee is within 1 to 4°; the front leg is out by a steady 9 to 14°. Projecting the true joints into the picture
puts the far hip about 9 cm from where the model draws it, relative to its own knee and ankle. The figure's pelvis
stays square to the camera through the stride; a real bowler's opens towards the batter, which moves the far hip the
way the model draws it. So the figure may overstate this error for real people, and a correction fitted to it would
be fitted to the figure. Using the near hip, the mid hip, or the hip-to-ankle distance for the angle all did worse or
no better. Without knee angles measured on real bowlers this stays as it is, with its error shown.

**Each reading now carries its typical error** (`metrics.MARGIN`, shown as "± n" beside the value and in the
report): the mean error above for that measurement and camera side, only where it was measured, and not on a reading
marked as an estimate.

**Still wrong on the rendered figures:** one clip from behind with a 45° side-bend is read as from in front, with the
release height 29 points out (the faceless figure, §5; no real clip from behind has done this).

## 9w. Only what the app can stand behind: advice held to each reading's error, and readings marked down (2026-12-24)

Ten auditors each measured one part of the pipeline against the truth on disk (17 rendered deliveries with every
angle known, hand-labelled real frames, the same real clip run twice and at WhatsApp quality). Six reports were
finished when this was written (advice, knee and trunk, arms, 3D skeleton, camera view, when to refuse). None
found a cheap way to put the joints in a better place. What they found is that the app said more than its
measurements support:

- **Advice.** 75 of the 139 pieces of advice the rules gave on 110 stored runs sat closer to their line than the
  reading's own typical error. On 15 international and IPL clips the app listed 24 priorities, 22 of them
  unsupported (a "low" release for Bumrah at 104%, a head "falling away" on 11 of 13 international bowlers).
- **Head position** read 18 to 21 cm for a true 5 cm on rendered bowlers.
- **Release height from behind or in front** is good to about 9 points of height against bands 4 points wide.
  Five real clips measured by hand on the frames were out by +9, +8, +6, 0 and -12: the bowler's size, in both
  directions, so no correction fits.
- **Shoulder and hip alignment at back-foot landing** (and the action type and "mixed action" built on them): a
  shoulder line truly front-on read 232 to 235 on five rendered clips, and the same real delivery run twice moved
  hip-shoulder separation by 8 to 11 degrees, with the rating flipping on 2 of 7 pairs.
- **Elbow extension**: with the joints known exactly, straightening along the camera's line of sight read as none.
- **The "±"** ignored frame rate. At 25 to 30 fps a landing one frame out moves the back knee by 13 to 16 degrees
  on real clips against a stated 2.

What changed (`metrics.ts` `GATES`, `EXPECTED`; `coaching.ts` `ADVICE`, `verdict`; each rule has a switch):

| Rule | Effect |
|---|---|
| Advice, a "risk" label and praise each need the reading to clear its line by more than its "±" | inside it, a reading on the wrong side of the line goes on a "Too close to call" list with no drill |
| The score ramps across the "±" instead of jumping at the line | same clip run twice: score differed by 8 on average and 23 at worst, now 2.6 and 7 (auditor's prototype, n=8) |
| "±" = the figure measured against truth, plus what one frame does to that reading at its key moment | timings show one frame of the footage |
| Release height is rated side-on only; head position and the ankle gap are shown, never rated | the ankle gap at front-foot landing is not the stride length the studies quote |
| Shoulder alignment, hip-shoulder separation, counter-rotation: shown as estimates, never rated; no action type | the "mixed action" warning is no longer given from one camera |
| Elbow extension is an estimate wherever it is shown | |
| A release the engine itself gives under 0.5, or put between the other arm's tops: everything read at that frame is an estimate until the release is confirmed | |
| Release height outside 90 to 135% of height, or any reading outside what a body can do: an estimate, not rated | |
| A clip that does not look like a delivery measures nothing | |
| A flagged non-bowling-arm span is not grown through frames where the bowling wrist is the misread one | moves net100 609 to 615 only (166 stored runs compared) |

Measured on 98 stored runs (73 real and rendered clips on the shipped pose model, 9 fresh sample runs, 16 fresh
rendered runs), old rules against new on the same joints; bowling arm, view and key moments identical on all 98:

| | international (28) | club (22) | rendered (48) |
|---|---|---|---|
| priorities given | 30 -> 1 | 32 -> 3 | 58 -> 4 |
| of them labelled "risk" | 7 -> 0 | 9 -> 0 | 0 -> 0 |
| strengths listed | 24 -> 17 | 31 -> 13 | 74 -> 59 |
| clips with a headline score | 19 -> 2 | 20 -> 4 | 46 -> 25 |
| readings shown as measured | 107 -> 80 | 122 -> 85 | 252 -> 240 |

**The cost, plainly.** A clip filmed only from behind or in front no longer gets a headline score: from there one
reading (side-bend) is rated, and a score needs three. Real faults are also lost with the false ones: on rendered
bowlers a front knee truly at 140 (read 153) and a side-bend truly at 53 (read 49) now sit under "too close to
call" or go unsaid, and a real mixed action filmed from behind is not warned about. The priorities that remain on
real clips are not all right either: "Release point is low (102% ± 3)" on a side-on IPL clip filmed from ground
level, and 94% on a spinner.

**Tried and not kept.** Taking the forearm's middle length in place of its longest for the lost-wrist rule (it
stopped four false rebuilds from behind, and their release heights then fell about 10 points further from the
figures measured by hand, because the same misread frame inflates the bowler's size). Arc interpolation of a
hidden arm (0.146 trunk lengths out against 0.098 for the placement shipped, n=156). Near hip, the 3D lifter and
three other variants for the front knee. Five ways of sizing the bowler from behind. A gate on a reading's own
confidence (14% wrong at 0.7 and over, 23 to 27% under 0.5: it does not separate them).

**Not checked.** The owner's WhatsApp clip could not be re-run (the file is no longer readable by the tools). The
WhatsApp-quality copies of real clips were lost in a restart and not rebuilt, so "same answer at low quality" was
not re-measured for this change. 670 unit tests pass; three clips were run end to end in a browser on the build.

## 9x. Second half of the audit round: key moments, the bowler's crop, who is followed, ball tracking (2026-12-24)

The four audits cut off by the restart (key moments, ball tracking, picking the bowler, code defects) were re-run and
their supported findings built. Each fix was re-measured by its implementer before it went in.

**Key moments (`events.ts`).**

| Change | Measured |
|---|---|
| A rise of the bowling arm that starts on the clip's first frame counts | clips cut 0.15 s before the release (23 with hand labels): release error 31.0 -> 4.6 ms, wrong arm 2 of 19 -> 0. Whole clips: one changes (ipl01, release 9 -> 8; frame 8 is the arm at the top with the ball in the hand) |
| Back foot's first touch is 0.07 s before it stops (was 0.055): two frames at 24 to 30 fps | 16 hand labels: mean 46.6 -> 36.5 ms, bias +21 -> +1; better on 5, worse on 1 by a frame. In-sample: the same labels the 0.055 came from |
| A landing or follow-through that typical timing puts outside the analysed frames is left out, not pinned to the first or last frame | follow-through on the last frame 21 of 73 stored clips -> 0; back-foot landing on frame 0 with nothing before it 5 -> 2 |
| A video that skipped frames between the back foot and the follow-through: a tip, and readings at the landings shown as estimates | with every second frame gone the landings came out 90 to 165 ms early. No stored clip is flagged. Putting the missing frames back (which restores them to 2 to 10 ms) is prototyped, not built |

Across 98 stored runs: bowling arm and view unchanged on all; 28 have a moment moved or left out; 5 rated readings
moved (club side-on back knee 172 -> 160, both "good").

The rendered bowlers cannot score foot landings: their feet slide at 2 to 3.5 m/s through the scripted landing
times, so the "16 ms early" in 9v is the truth file, not the rule. On real hand labels the foot cue is late, not
early. Nothing was changed to suit the rendered figure.

**The replay's kinetic-chain verdict is off.** On every rendered clip timed finely enough to be given one, the
replay said "out of sequence" when the true order was in sequence (the hip line seen from the side turns in depth
only; its peak fell on the start of the search on 10 of 11). The bars are still drawn.

**The bowler's crop (`detector.ts`, `tracking.ts` `CROP2`).** When a wrist or elbow lies within 6% of the pose
crop's edge and the picture goes on beyond it, the pose model is run once more on a crop grown 30% that way, and the
second answer is kept only if that wrist's confidence did not fall. Fires on 25 of 2,511 real frames (13 of 39
clips), kept on 21. Blind judging of all 28 firing frames (A and B shuffled): app better 9, worse 1 (small), no
difference 16, cannot tell 1, and on the one frame where the wider crop took in another person the guard kept the
first answer. Largest gain: crouchend at release, wrist about 14 cm nearer the hand. Release height then fell on two
front-on clips (crouchend 115.9 -> 112.2, ipl01 112.6 -> 105.1) because the arm, part of how the bowler is sized,
is now longer; neither has a hand-measured value and neither is rated.

**Who is followed (`tracking.ts`, `bowler.ts`).** A track is no longer ended by a forbidden pairing costing a
million: every pairing now costs at most what "no match" costs (nz_g's bowler is followed through the
follow-through; chosen person and boxes inside the window identical on all 141 stored scans). A person with both
hands above the head for as long as one hand is marked down (the umpire pulling a jumper off): the first choice
changes on one clip, from the umpire to the batter, still not the bowler. Offering near-deliveries under "Other
deliveries" is built and switched off (`SELECT.offer`): it put the real bowler second on the two clips where an
umpire or fielder is followed, and offered four people who were not bowling, each shown and counted as a delivery.
Three real clips of 43 still follow the wrong person.

**Independent review of this change** (a reviewer who saw only the diff) found seven defects, all fixed before
release: the first version of the tracker change could hand one person's track to a neighbour (reproduced, now a
unit test); a release set by hand in the ball tracker was overridden by the frame timed on the pitch; the
skipped-frames rule could not be lifted by confirming the landings; near-deliveries were counted as deliveries
(hence the switch above); the replay showed "Back foot contact" on another moment's frame when the landing was left
out; and a left-out landing narrowed the check on the non-bowling arm to two frames.

**Same answer at WhatsApp quality** (eight real clips re-encoded to 848 px and 900 kbit/s, run in a browser on this
build, against their full-quality answers): bowling arm and view the same on 8 of 8; release frame the same on 7,
two frames (33 ms) out on one 60 fps clip; foot landings the same or one frame out on 7, two frames on one.

**Ball tracking (`balltrack.ts`, `tracker.ts`, `pitchmap.ts`, `onpitch.ts`).**

| Change | Measured |
|---|---|
| The timed release frame is kept with the pitch record and used on every path | 9 rendered clips: speed error 2.1% -> 1.2%. Three gun clips on those paths: 5.5% -> 4.3% (one of three worse by 1.3 points) |
| "Since last time" states a change in pace, spread or good-length share only beyond twice its standard error | an unchanged bowler was told of a pace change 45 to 81% of the time (simulated days of 3 to 24 balls); now 0 to 9%. A real change is stated less often; not measured |
| The ball's clock uses the video's own frame times after the analysed frames | time since release 38% and 54% short on the two stored clips with uneven timing -> under 0.5%. No ball was tracked on those two, so this is arithmetic |
| A bounce nobody saw carries doubt to the stumps; the hitting/missing call is made last | height at the stumps stated +-1.3 cm and 16 cm out -> +-12 to 19 cm, holding the truth 76 to 84% of the time; confident wrong calls 46 -> 9 across four simulated sets; about 170 calls that were confident and right become "too close to call" |
| When the ball was seen after the bounce the fit frees the bounce | simulation only: spin, turn of 1.5 degrees or more named 124 -> 148 of 149; stumps calls wrong 13 -> 6 of 175. No rendered or real clip on disk takes this path |

Speed on the three gun clips (+5.1, -2.7, -5.2%), the refusal of the fourth, and every figure on the nine rendered
clips are unchanged by the whole set.

**Not built.** Movement naming at 2 sigma (a trade: straight balls named as moving 5.4% -> 1.0%, real swing named
96% -> 90%). A floor on the line's error when the app finds the pitch itself. Gap filling for skipped frames. A
clip that ends just after the release (no fix found). A follow-through cue on a foot still in the air (no test for
"the foot is down" works).

## 9y. Videos that skip frames: the key moments are found on a gap-filled copy (2026-12-24)

Phones and messaging apps sometimes drop frames. The foot landings are found from how the foot moves from frame to
frame, so frames missing inside the delivery put both landings 90 to 330 ms early. Now, when a step between frames
is 1.5 usual steps or more, the key moments are found on a copy of the joint series with the missing frames put back
half-way between their neighbours, each moment is moved to the nearest real frame, and everything measured, drawn
and stored uses real frames only (`gapfill.ts`, `GAPFILL`). Timings between moments use the frames' own times.

Measured by removing frames from stored clips and comparing with the same clip's full-frame answer (mean shift, ms):

| Frames removed (71 clips: 42 real, 29 rendered) | | back foot | front foot | release | arm or view changed |
|---|---|---|---|---|---|
| every 2nd over the delivery | before | 123 | 135 | 52 | 9 |
| | now | 18 | 32 | 17 | 3 |
| 2 of 3 over the delivery | before | 175 | 206 | 110 | 21 |
| | now | 23 | 24 | 18 | 4 |
| one 0.1 s gap | before | 78 | 93 | 20 | 1 |
| | now | 4 | 30 | 0 | 2 |
| 2 of 3 from 0.5 s before to 0.15 s after | before | 330 | 313 | 143 | 25 |
| | now | 43 | 46 | 25 | 3 |

364 of 411 cases better, 32 the same, 15 worse. The two bad ones: on two 30 fps clips thinned to 10 fps across the
whole delivery the repair picks the wrong arm (without it the arm is right and the landings a third of a second
early). Evenly timed clips are untouched: 71 of 71 stored clips byte-identical, checked by the implementer and again
by an independent reviewer; of the stored clips only the two with real uneven timing change (one back-foot landing,
two frames). A club clip with frames really removed from the file (every second one over 0.8 s) was run in a browser:
landings and release at 1.20 / 1.44 / 1.60 s against 1.20 / 1.48 / 1.56 s on the full clip.

Readings at the landings stay estimates on such clips, with a tip saying why. Next to a missing frame the one-frame wrist-misread mend did not recognise a misread (shown on
synthetic joints, not on a real clip). It is now mended on the real frames first where the misread's two neighbours
are within 0.08 s of each other, which covers a missing frame at 50 fps and above; at 30 fps it is left as it was,
because there a true release is itself one frame wide (mending on real frames first everywhere made 58 of 411
removed-frame cases worse and 1 better). The rule kept changes none of the 411 cases nor any stored clip. No real clip on disk has frames missing inside the delivery and hand-labelled moments.

Also: a ball whose bounce fell just after its last sighting was given a pitch point with no length, line or swing;
it now has them (figures for every ball whose bounce was seen are unchanged, 85 of 85 identical).

## 9z. A person who is not bowling is no longer presented as a delivery (2026-12-24)

Three real clips of 43 follow someone who is not the bowler (a batter, two fielders). No rule was found that picks
the real bowler first without changing a clip that is right, so who is followed is unchanged. What changed is that
two more of them are now told apart from a delivery and nothing is measured on them (`bowler.ts` `DELIVERY`,
`notADelivery`): when the release itself was read as unsure (under 0.5), the clip is not a delivery if neither hand
goes a fifth of the body's height above its shoulder around the release (a fielder walking), or if the two wrists are
never 0.3 of the body's height apart (both hands on a bat). A release the user placed is never doubted.

Replayed on 424 stored runs (73 clips on two pose models, plus others): the two new rules fire on those two clips
and on no clip where the bowler is followed (nearest: 0.29 against the 0.2 bar, 0.63 against 0.3). All three wrong
clips now show the warning with every reading withheld. Each new rule rests on one wrong clip, and only three right
clips have an unsure release to test the bars against, so a real bowler with an unsure release and a very low arm
could be warned wrongly; that was not seen.

## 9za. What the page says now agrees with itself (2026-12-24)

A critic who had not seen the day's work read 17 result pages and 40 exported results and found the screens
contradicting the rules behind them. Fixed (display only; no measurement, rating or score changed, and the exported
results of eight re-run clips are identical): a clip that does not look like a delivery now says so in a banner at
the top, rates nothing, offers no practice plan or all-clear and switches off the replay, Face it and ball tracking
(before, the only mention was a bullet at the bottom under a green "nothing stands out"); a reading on the "Too
close to call" list carries that verdict in every panel, the report and the replay (it read "Watch" in one place and
"Risk" or "Good" in another); back health says "too close to call", not "not measurable from this view", when the
view is right; the "timings ±N ms" line is not claimed on a video that skipped frames or when a landing was placed
from typical timing; from behind, side-bend is called side-bend and unsigned (it read "Trunk lean -32°"); the
hip-shoulder tag is gone from the 3D pane from behind; at the release frame the card shows the rated release height,
not the 3D figure's (they differed by up to 33 points); one fault is not listed as both a priority and too close.

Left open from the same read: a score and strengths are still shown while the bowling arm is in doubt; a clip can be
"Excellent" with nothing praised; and one delivery uploaded at full and at WhatsApp quality got opposite advice on
release height (112.7% "high" and 101% "low", each stated ± 3), which says the ± 3 does not hold at low quality.

**Followed up the same day.** That delivery's hand leaves the top of the picture at release (seen on the frame), so
neither figure was a measurement. The pose model cannot place a joint outside the picture, and the wrist sat 1 to 2%
of the height under the top edge, just inside the old rule's 1%. A wrist within 0.3 of a forearm of the top around
release now counts as a hand out of the picture (`HAND_OUT`): release height is shown as an estimate and not rated,
with the tip to leave room above the bowler. Of 98 stored runs this marks that one clip (both copies); the rendered
truth clips are unchanged. Separately, a bone near the release is capped at 1.15 times its longest elsewhere in the
stride when sizing the bowler (`REL_H.cap`): the low-quality copy had its elbow misread on the release frame, a
forearm three times its length and a bowler sized 5% too tall. That moves two stored clips by under a point. On the
other seven WhatsApp-quality clips release height stayed inside its stated error (2 side-on within 3, 5 from behind
or in front within 9), except hatfield from in front (109 -> 88, already shown as an estimate).

**After an independent review of both changes (same day).** The bone cap is switched OFF (`REL_H.cap = 0`): as first
written it lost the leg scale when the back leg was hidden near release (110.4 -> 104.6 on one fixture), it can shorten
a bone that is honestly longest at the release, and it bought 2 points on one clip. The hand-out rule now takes the
forearm from the frames round the release, not the whole clip (from behind the bowler shrinks as he runs away). With
that it marks four of 98 stored runs, all the same club delivery in three framings; on each the frame shows the hand
cut off at the top (two of them had read 126% and 130% as "measured"). Their scores go 83 -> 80, and to no score
where too few rated readings remain. Results saved before 24 Dec that carry the not-a-delivery flag with readings
still in them are shown as they were. The squad summary's too-close list now matches the result page's.
The compare page, the player page's trend chip and the two-camera table now carry the "too close to call" verdict
too, and the compare page does not call such a reading better or worse (seen in a browser on the compare page only;
the other two by type-check and reading).

## 9zb. A saved analysis is worked out again when the rules change (2026-12-24)

A user reported the 3D replay still putting the ball in the wrong hand after the wrong-arm fix was live. The live
build read his clip correctly (right arm, release at frame 60); what he had open was the analysis saved in his browser
before the fix, and a saved result was never worked out again. Now each analysis is stamped with the revision of the
measuring rules (`ENGINE_REV` in `api.local.ts`), and one saved under an older revision is re-measured from its stored
joints the next time it is opened (about a second, no models run), keeping the user's own edits to the key moments,
arm and height. Checked in a browser: a saved result altered to left arm with the release ten frames late, and its
stamp removed, came back as right arm with the release at frame 60 on reopening. Not covered: fixes to the joints
themselves (the first stage) still need the clip analysed again, and an analysis whose stored joints are gone keeps
its old result. `ENGINE_REV` must be raised with every change to what the second stage reports.

## 9zc. The replay's body, videos read wrongly, and a doubtful arm (2026-12-25)

Nine auditors, five fixers, three review passes with repairs between them, and a blind test. What went in:

**The 3D replay.** On a clip from behind whose bowler leans 45 degrees at release, the replay stood him almost upright
(2 degrees), so the ball, though in the right hand, was on the wrong side of his body: it looked like the wrong arm.
The cause was `buildMotion` (`biomech.ts`) lifting the trunk to reach the release height. The trunk is no longer moved.
Ball on the wrong side of the hips: 5 of 9 real clips -> 0. On 5 rendered rear clips the ball wrist's error went
515 -> 111 mm. Worse: on two broadcast clips (bumrah, afg_a) the arm is drawn worse at one judged frame, and from
behind the drawn hand is now on average 5 points of height under the release-height reading.

**Blind test** (60 pairs of real frames, 3 judges, majority): new better 49, worse 7, same 2, no majority 2. Replay 24 / 4 / 2;
left/right rules 19 / 0; person followed 6 / 0. Moving the follow-through earlier lost every pair it decided and was taken out.

**The bowling arm.** A dark copy of a right-armer's clip read left-arm at 0.79 confidence; now right, release exact. Both
wrists read on one spot cap the release at 0.3 confidence. Confirming the arm the app already chose no longer mirrors the
labels. While the arm is in doubt the page asks which arm bowls and rates nothing, on every screen.

**Who is followed.** A choice whose hand never goes up and over gives way to a person whose hand does: right on 36 -> 38 of
39 stored real scans, none broken over 2,487 replays. Only two real clips are actually corrected.

**Reading the video (`video.ts`).** Fragmented MP4s over 4 MB were cut after the first 4 MB (one left-armer came out
right-armed from the part that was left); fragments that do not join exactly drifted up to 0.26 s; edit lists and a late first
picture were ignored; beside skipped frames Chrome could show another picture. All are corrected and checked in Chrome
against files with the frame number painted in. Analyses saved earlier open with the old numbering, so their marks still fit.
Safari and Firefox were not run.
Known faults left: a fragmented file is held in memory whole while its frame list is read; and a
delivery picked in an older analysis may not be found again if the picture starts over 0.4 s after the sound.

**Front-foot landing** goes back to the first frame of the same stop, not from behind and only for a descending foot: better
on 4 real labelled clips, some of which were also used to choose the rule.

**Stated errors.** Release height carries what one frame of doubt does to it (+-8 to 15 at 24 to 30 fps, was 3). Side-bend 6,
trunk lean 5. A score needs two readings clear of their lines: of the stored real clips the club side-on and portrait lose theirs.

**Ball tracking.** With nobody watching, a pitch found from the wickets alone is refused (128 km/h read 112 +- 6), and so is
a ball first seen over 110 ms after the release. A changed arm or release drops or re-opens the ball track.

**Open.** Every pitch is taken as 22 yards (junior pitches read up to 46% fast). Slow motion left at normal speed now
gets a tip (`slowmo.ts`: the hand rises under 8 torso lengths a second; no false alarm on 60 real-speed clips), but 2x and 3x mostly pass
unnoticed. The Coaching tab, metric cards and report still say "Good" for a reading that is on the good side by less than its error. One frame's difference in the release can turn a score into no score.
Of 1,466 arm-frames judged by eye by one auditor before the fixes, 81 were wrong and drawn solid; the fixes were estimated to
leave about half. The front knee (8 to 9 degrees too straight on rendered figures) is unchanged.

## 10. Still to do

- Telling an umpire's signal or a fielder from a bowler when the clip has no clear delivery near the camera (§9j), and the
  spinner whose bowling arm is a coin flip.
- On the pitch (§9i, §9l): a session at a marked-out pitch with a tape measure, and with a second camera side-on: how far in front of the front foot real bowlers let go is the largest thing the rendered deliveries cannot say.
- Lab validation against marker-based motion capture (real bodies, real knees): the synthetic body can't say whether
  the detector's knee placement on a bent knee differs on people.
- Two real phones on the same balls (a side-on and a behind-the-stumps phone through a net session): the pair
  features are measured on rendered pairs and on real clips of different balls, not yet on one real ball filmed twice.
- The bowler-finding step on broadcast footage (a batter's swing or an arm turn in the gather can win); and the
  camera's height, so heights and side-bend from a high broadcast camera can be corrected.
- A radar-gun session for ball speed.
- Spinners: a release rule for slower arms.
- Left/right label consistency in the browser's pose model at 60+ fps side-on, and front/back from behind (both seen
  mainly on the faceless mannequin). A view correction now repairs the labels (§5); the automatic reading still
  needs the face or the direction of travel to tell front from back.

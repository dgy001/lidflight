# Project Failures

This log records independent failures, rejected outcomes, and verified prevention rules for the Mac motion flight game.

## 2026-08-25 · Production hash check selected a stale retained asset instead of the served bundle

- Task: Verify that the installed inverse-curvature production bundle exactly matches the built workspace asset.
- Stage: Post-deployment integrity check.
- Expected: The verification should hash the JavaScript asset referenced by the live production HTML.
- Observed failure and evidence: A generic `find ... | head -n 1` selected the retained older `index-BNpX77ku.js`, producing a false mismatch against the new workspace `index-BLeNMqjo.js`, even though production HTML already referenced the new bundle.
- Root cause: Runtime deployment intentionally retains content-hashed assets, so directory order is not a valid way to identify the active file.
- Attempts: Compared the first filename returned from each asset directory once.
- Solution: Read the exact asset path from live `43177` HTML, then hash that same relative path in the workspace and installed runtime.
- Verification: Live HTML references `assets/index-BLeNMqjo.js`; both exact files have SHA-256 `c749b1fc42be9a57efc0425480a4cea8efd0acda16ec70a9649ad95fee90ef38`.
- Prevention rule: For content-hashed builds that retain old files, resolve the active asset from the served HTML; never infer it from directory order.
- Status: resolved

## 2026-08-25 · Earth-like curvature hid the terrain, opposite to the requested inverse-curvature mountain

- Task: Make the planetary world-mountain feel visibly enormous while preserving the user's intended cosmology.
- Stage: User acceptance after the Earth-radius horizon and 60,000 km scale pass.
- Expected: The mountain surface curves upward away from the player. With exceptionally high visibility, the player can see extremely distant mountain body rising toward its remote head; ordinary Earth curvature must not hide it below a horizon.
- Observed failure and evidence: The user clarified, “我应该是能看到头的，如果可见度特别高。毕竟我想要反曲率的山.” The delivered shader applied normal Earth curvature, bending every distant LOD downward and deliberately occluding it.
- Root cause: The earlier “like a distant sea horizon” comparison was interpreted as a literal positive-curvature requirement. That substituted a familiar planet model for the user's inside-out, reverse-curvature mountain geometry.
- Attempts: Added a 6,371 km-radius downward terrain bend and verified that it hid the continued terrain. The implementation worked technically but contradicted the clarified visual rule. The first physical inverse-curvature pass removed that shader bend, put the positive quadratic rise into `terrainHeight`, raised clear visibility to 1,000 km, and rendered without browser issues at P95 17.7 ms. It was not accepted internally as complete: with the 0.38 main downhill slope, the inverse surface does not reach its lowest point until roughly 2,421 km, so the 998 km ring could raise the lateral edges but could not yet show the abyssward body climbing back into the sky.
- Solution: Removed all camera-relative downward vertex bends and added the positive 6,371 km-radius term directly to `terrainHeight`, so close voxels, collision, trees, and every LOD share one static inverse surface. Kept the 60,000 km mountain axis and 0.38 main slope, extended clear atmosphere and the camera beyond 6,000 km, retained detailed 3.8/31/157/998 km rings, and added a 6,144 km physical cosmic ring. That ring passes the calculated 2,421 km abyssward minimum and shows the same mountain rising again rather than disappearing behind a horizon.
- Verification: `output/playwright/inverse-curvature/pass-2-abyss-6144km.png` visibly shows physical terrain descending toward the remote minimum and climbing back around the sky; `pass-2-contour-6144km.png` shows the lateral world body curling upward; `pass-2-summit-6144km.png` shows uninterrupted summitward terrain; and `pass-2-dynamic.png` verifies a moving 90° turn without black blocks, LOD cracks, or world jumps. Preview telemetry was P95 17.3 ms, P99 17.7 ms, maximum 28.1 ms with one of 240 sampled frames over 25 ms and zero browser issues. Production serves `index-BLeNMqjo.js`; its workspace and installed SHA-256 both equal `c749b1fc42be9a57efc0425480a4cea8efd0acda16ec70a9649ad95fee90ef38`. `production-real-sensor.png` verifies `gyro-6axis`, `6-AXIS IMU · HINGE ONLINE`, lid 118°, AI ceasefire, P95 17.4 ms, P99 17.7 ms, maximum 28.0 ms, one of 240 frames over 25 ms, and zero browser issues.
- Prevention rule: When the user defines impossible or speculative world geometry, preserve its sign and topology exactly; do not normalize it into real-world physics merely because an analogy mentions the sea or Earth.
- Status: implementation and internal spatial/runtime verification complete; user acceptance pending

## 2026-08-25 · A 315 km mountain slice was still a small mountain pretending to be a world

- Task: Make the world-mountain feel planetarily endless from ordinary flight altitude.
- Stage: User acceptance after the continuous world-mountain rebuild.
- Expected: The visible 315 km should be only a tiny inhabited patch of an Earth-sized mountain whose summit, foot, and global silhouette are thousands of kilometres outside the current view. As at a distant ocean horizon, the physical surface must continue far beyond sight and curve out of view.
- Observed failure and evidence: The user first reported that the current world can still be seen “to the end,” then explicitly rejected a horizon-only diagnosis: “山还不够大！这个山作为世界也太小了.” The terrain is procedurally continuous, but its major folds repeat over tens of kilometres, its relief is clamped to roughly 310 km total, and its whole authored visual vocabulary fits inside the current clipmap.
- Root cause: The renderer and the terrain generator both stayed at regional scale. Flat camera-tangent LODs exposed distant land, but the deeper failure was that the mountain's terraces, folds, ravines, and hard height limits described a large conventional mountain rather than a planetary body.
- Attempts: Enlarged the clipmap, extended the same terrain function summitward and abyssward, increased relief beyond 100 km, and initially proposed Earth-radius curvature as the primary fix. The user correctly rejected curvature alone because it would merely hide the boundary of an undersized mountain.
- Solution: Expanded the continuous mountain to a 60,000 km authored climb axis and 30,000 km summit-to-abyss relief, with planetary folds spaced hundreds to thousands of kilometres apart, nested regional ravines, a 0.38 rise/run main slope (about 20.8°), the original two-metre voxels and 13–23 m trees, and one 6,371 km-radius terrain bend shared by the near, shoulder, and far LODs. The multiplayer server coordinate bound was expanded to 100,000 km so online movement does not silently collapse the new world back to regional scale.
- Verification: `output/playwright/world-mountain-v2/pass-1-contour.png`, `pass-1-summitward.png`, and `pass-1-abyssward.png` cover all three spatial directions; `pass-1-dynamic.png` covers a live climbing turn without cracks or black cutouts; and `pass-2-steeper-summitward.png` verifies the final 0.38 slope at P95 17.6 ms, P99 17.8 ms, maximum 17.9 ms, with zero browser issues. Production serves `index-BNpX77ku.js`; its workspace and installed SHA-256 both equal `f64ef5b3870b4b80d115d857548793ffb492e622a643b2ed47d2ea5da1baba0c`. `production-real-sensor-steeper.png` verifies `gyro-6axis`, `6-AXIS IMU · HINGE ONLINE`, lid 117°, AI ceasefire, P95 17.4 ms, P99 17.7 ms, maximum 17.9 ms, and zero browser issues.
- Prevention rule: “Procedurally infinite” and “hidden by a horizon” are not enough. A world-mountain's feature hierarchy and authored vertical span must themselves be planetary before curvature, fog, or draw distance can support the illusion.
- Status: implementation and internal spatial/runtime verification complete; user scale acceptance pending

## 2026-08-25 · A continent covered in mountains was still not a world that is itself one mountain

- Task: Replace the ordinary planet-scale landscape with the user's actual cosmology: the whole world is one mountain, inhabited on its body, while climbable space continues above and abyssal mountain strata continue below.
- Stage: User acceptance after the continental multi-region rebuild.
- Expected: There is no normal sea-level world with mountains placed on it and no terminal mountain foot. Every visible direction belongs to one connected world-mountain; climbing, lateral traversal, and descending reveal further physical strata instead of a backdrop or boundary.
- Observed failure and evidence: The current verified build contains a continent, ocean horizon, caldera island, rainforest, canyon, several mountains, sky islands, and a colossus. It is a broad conventional world, but its coordinate system is still a mostly horizontal land-and-sea surface with mountain objects on top.
- Root cause: The terrain model remained an island/continent heightfield organized around a global water plane. Previous iterations enlarged landmarks and draw distance without changing the world's underlying spatial idea.
- Attempts: The first world-mountain field correctly removed the global ocean and produced a continuous summitward flank at spawn, but the first abyss route at `qa-pos=0,0,30000` rendered as one full-frame brown block. Center-ray evidence hit an unnamed mesh at 0.0 m. The cause was isolated to legacy close-voxel columns: a negative-height surface was incorrectly extruded upward to the former zero/sea datum, enclosing a camera that was correctly flying 9.4 km above the lower terrain. Replacing that extrusion with a shallow lower crust fixed the occluder, and the same route then center-hit physical horizon terrain at 38.1 km with P95 17.6 ms and zero console issues. Visual review still rejected this first field as final: its 0.34 rise/run slope and over-dense repeated forest belts made the lower world read as a conventional range of hills, not one terrifying planetary flank. A second 0.62-slope pass reduced trees from 8,274 to 5,238 and preserved P95 17.6 ms, but its spawn evidence became an uninterrupted close snow wall with almost no sky or forward route—planetary numbers without traversable composition. A third physical ascent-fault pass opened a forward valley but created near-vertical LOD transitions that filled the upper frame with grey faceted overhangs; it was rejected and removed rather than hidden with fog. The fourth contour-flight composition removed the wall and showed the intact upper flank from a 280 m inhabited shelf, but an extreme -42° look-down exposed a dark semicircular gap between the 184 m near-LOD camera cutout and the voxel chunk coverage. The final pass narrowed that cutout to 112 m, moved the first lower cloud archipelago from 19 km to 6.5 km, raised the opening flight to 1.2 km, and re-ran the same extreme view without the gap. The last continental build remains preserved intact at `backups/2026-08-25-pre-world-mountain/lidflight-pre-world-mountain.tgz` with SHA-256 `20c340a027551655ffe9fe2ecf40c70cdbc94d34a3608998492819193896b298`.
- Solution: Replaced the continent/ocean model with a continuous 0.62-rise/run planetary mountain field, kilometre shoulder terraces, multi-kilometre buttresses and ravines, repeating inhabited climate belts, a long contour-flight spawn, physical summitward and abyssward cloud strata, and a 315 km visible clipmap. The global ocean plane is disabled. Negative layers use a shallow voxel crust instead of extruding to a fake zero datum. Existing Mac motion controls, multiplayer, weapons, health, AI ceasefire, and the physical colossus remain intact.
- Verification: `final-world-mountain-spawn.png` proves the 1.2 km inhabited contour with the upper body leaving the frame and lower space opening on the opposite side. `final-world-mountain-dynamic.png` covers a live 18 s ascent-and-turn from heading 90° to 184° and altitude 1.2 km to 1.48 km; streaming P95 was 18.2 ms, P99 18.7 ms, maximum 19.1 ms, with zero frames over 25 ms and zero console issues. `final-no-black-cutout.png` repeats the -42° extreme look-down without the previous dark cutout. Additional fixed routes reached the upper world at 14.9 km altitude and center-hit the physical shoulder LOD at 30.7 km, the lower world at 5.4 km above its surface, and a lateral route 60 km from spawn at 20.7 km altitude. Production serves `index-C6iUKFPz.js`; its workspace and installed SHA-256 both equal `e8dddd481434c7ce0810341c2332701b9169b5eecaf626c803a9a0bc1e2dcd42`. The real production page reports `本机姿态正在飞行`, `6-AXIS IMU · HINGE ONLINE`, lid 126°, `gyro-6axis`, AI attacks disabled, P95 18.1 ms, P99 18.4 ms, maximum 18.7 ms, zero frames over 25 ms, and zero console issues.
- Prevention rule: Never model this requirement as a bigger isolated peak, a close wall, a cone on a plane, or a painted background. The mountain must be the traversable world coordinate system itself, and completion requires route-based proof both above and below the inhabited band.
- Status: implementation and internal route verification complete; user acceptance pending

## 2026-08-25 · Final visual QA started after its disposable preview service had exited

- Task: Capture the final spawn, sky-island front/back, colossus, and return-ocean views from the newly built asset.
- Stage: Final end-to-end visual QA preflight.
- Expected: The disposable `43178` preview should answer before the five-case browser run begins.
- Observed failure and evidence: The first case stopped immediately with `net::ERR_CONNECTION_REFUSED` at `http://127.0.0.1:43178/`; no screenshot case ran and no partial result was counted.
- Root cause: The earlier disposable preview process had ended before the final build-and-capture pass.
- Attempts: One five-case run was attempted and stopped at the first navigation failure.
- Solution: Check the exact port first, start one fresh disposable preview from the current `dist`, verify its asset response, then run the bounded five-case suite once.
- Verification: The port was checked first, a fresh `43178` preview served `assets/index-DeSBM3nj.js`, and the single bounded rerun completed all five cases: `final-spawn.png`, `final-sky-front.png`, `final-sky-back.png`, `final-colossus.png`, and `final-return-ocean.png`. Every page had zero console issues; steady P95 ranged from 17.2–17.6 ms.
- Prevention rule: Treat disposable preview liveness as an explicit precondition; never spend the visual-test budget before the exact asset endpoint answers.
- Status: resolved

## 2026-08-25 · Teleported world QA was obscured by a pursuing remote aircraft

- Task: Verify the new ocean and caldera region from fixed far-off world positions.
- Stage: Cross-region visual QA.
- Expected: The capture should show the physical island, ocean horizon, and terrain continuity.
- Observed failure and evidence: Three CLI screenshots exceeded the fixed 5 s capture window, while longer one-shot Chrome captures completed but showed a single faceted green, red, or purple object covering nearly the whole screen. Runtime remained healthy at `frameP95=17.2–18.6 ms`, zero frames over 25 ms, and zero console issues. A named center-ray probe first proved that the intended terrain was 25.7 km away; a fresh session then hit an unnamed mesh only 3.7 m from the camera, and its color changed with each battle session.
- Root cause: `qa-pos` kept the camera at a remote world coordinate while the demo multiplayer session continued normally. A pursuing remote aircraft could reach the teleported player and sit almost inside the fixed camera, obscuring the world and making GPU screenshot readback exceed the CLI timeout.
- Attempts: Waited for streaming to settle, lowered screenshot resolution, used a one-shot Chrome process with a 30 s capture timeout, moved the observer farther offshore, and added a center-ray diagnostic before identifying the near-camera mesh as a remote aircraft.
- Solution: Keep multiplayer simulation and telemetry live, but hide remote aircraft models only when the explicit fixed-position `qa-pos` world-verification mode is active. Normal Mac-controlled and keyboard play remain unchanged.
- Verification: `ocean-caldera-birdseye-fixed.png` shows the separate volcanic ring island, inner lagoon, ocean horizon, and main continent with no near-camera actor. `final-return-ocean.png` center-rays the physical ocean at 36.6 km through the back of the main range. The final sky-island front/back captures also keep the same QA-only guard while hitting the same physical island at 4.56 km and 4.39 km.
- Prevention rule: Fixed world-geometry QA must isolate its camera from unrelated pursuing actors; identify the center-ray object before treating a full-frame obstruction as a terrain or renderer defect.
- Status: resolved

## 2026-08-25 · A giant mountain wall was still not a vast traversable world

- Task: Deliver the combined scale lessons of Distant Horizons, Xenoblade Chronicles X, Shadow of the Colossus, Elden Ring, Microsoft Flight Simulator, Tears of the Kingdom, and Death Stranding inside the Mac-motion voxel flight game.
- Stage: User acceptance after the 6.8 km close-massif pass.
- Expected: A free-flight world should feel immense because landmarks remain visible across regions, take minutes to reach, can be circled and crossed, and coexist with ocean, islands, rainforest, plains, canyons, sky layers, and multiple horizons.
- Observed failure and evidence: Although `output/playwright/monumental-scale/pass-5-cloud-budget.png` made the mountain exceed the frame with correct tree and cloud ratios, the user still called the result “很垃圾”. The screenshot shows the root mismatch: a close terrain wall occupies most of the view, leaving little sky, distant silhouette, lateral route choice, or evidence that the land continues behind it.
- Root cause: Development optimized screen occupancy and authored metre values instead of the end-to-end spatial experience. A 40 km render world, 8 km hero distance, fixed spawn composition, and single dominant wall could not provide multi-minute approach, circumnavigation, planetary horizon, or regional discovery.
- Attempts: Increased terrain height, narrowed FOV, moved the mountain closer, corrected bird and cloud scale, lowered the camera, preserved trees, and restored smooth frame pacing. These improved apparent size but repeatedly solved the substitute problem “make this screenshot look larger.” During the continental rebuild, the first direct teleport to the south-east caldera rendered but the automation screenshot exceeded its fixed 5 s capture timeout while fresh nearby chunks were still being generated; this is now an explicit stress case rather than evidence of completion.
- Solution: Preserve the current working build, then replace the single-wall composition with a continent-scale multi-ring LOD world: open spawn basin, 30–70 km persistent landmarks, distinct ocean/island/rainforest/canyon/snow regions, navigable passes and backsides, vertical sky layers, and at least one physical moving colossus that can be freely circled.
- Verification: Internal route evidence now covers the complete spatial chain: `final-spawn.png` (open basin, trees, river, distant range, sky islands, moving colossus), `approach-15km.png` (physical route into the range), `backside-return.png` and `final-return-ocean.png` (navigable backside and ocean return), `ocean-caldera-birdseye-fixed.png` (separate volcanic island and open sea), plus `final-sky-front.png` / `final-sky-back.png` (the same physical sky island from both sides) and `final-colossus.png` (physical moving 1.12 km creature). The final asset `index-DeSBM3nj.js` runs on production `43177` with real `gyro-6axis`, hinge 115°, AI attacks disabled, zero browser issues, and steady P95 17.6 ms. User scale acceptance is still pending and is not inferred from internal verification.
- Prevention rule: Never use a single frozen screenshot or object height as proof of world scale; vastness must be verified through time, route choice, persistent distant landmarks, and complete spatial traversal.
- Status: implementation and internal route verification complete; user acceptance pending

## 2026-08-25 · Wide flight FOV kept the five-kilometre massif visually small

- Task: Make the authored landscape feel genuinely monumental from the aircraft instead of like ordinary hills.
- Stage: User scale-acceptance pass after the physical terrain and cloud-volume rebuild.
- Expected: The distant five-kilometre massif should occupy enough of the view to feel dominant while its actual geometry, trees, and approach remain readable.
- Observed failure and evidence: The user first reported that the world did not feel large with a 72–76° vertical FOV. After the fixed-spawn comparison proved that 54° made the same mountain roughly 43% taller on screen, the user still rejected the result as not feeling large enough.
- Root cause: Wide projection was only one contributor. The hero range still began about nine kilometres away, its heightfield was capped at 5.2 km, individual cloud puffs were roughly 160–230 m across, and the supposed scale-reference birds were authored at 7–16 m. Those oversized familiar objects made the correctly measured mountain read as a toy-scale backdrop.
- Attempts: Increased physical terrain scale, added scale anchors, lowered cloud banks, rebuilt the massif as continuous eroded geometry, and narrowed the flight lens to 54–60°. The lens change improved screen occupancy but did not cross the user's perceived-scale acceptance boundary.
- Solution: Keep the verified 54–60° lens, bring the dominant range materially closer, reveal 6.4–6.8 km of vertical relief, lower the flight into the valley, replace giant bird references with 1.8–3.2 m silhouettes, and rebuild the low cloud belt from denser 80–140 m cloudlets below the summit.
- Verification: `output/playwright/geometric-vista/final-standalone.png` and `output/playwright/geometric-vista/fov-54.png` proved the lens-only gain but did not satisfy the user. The second implementation is captured in `output/playwright/monumental-scale/pass-5-cloud-budget.png`: the six-kilometre crown now continues beyond the upper frame from the low-valley spawn, while metre-scale trees cover only its foot and the river remains a thin foreground plane. Frozen telemetry reports 6,479 scenic trees, zero console issues, `frameP95=17.70 ms`, `frameP99=17.90 ms`, and zero sampled frames over 25 ms. The restarted production page reports the same 6.8 km range and scale composition with `gyro-6axis`, `6-AXIS IMU · HINGE ONLINE`, AI attacks disabled, zero console issues, and `frameP95=17.20 ms`.
- Prevention rule: Tune and verify distant landmark screen occupancy before adding more geometry; wide FOV is a speed cue, not a substitute for monumental composition.
- Status: unresolved (second implementation and user scale acceptance pending)

## 2026-08-25 · Playwright runtime expected a missing bundled Chromium build

- Task: Capture the fixed-spawn 54° visual acceptance frame in a disposable browser process.
- Stage: Automated browser launch.
- Expected: Playwright should launch a headless browser and render the local WebGL scene.
- Observed failure and evidence: The first run stopped before navigation because its configured `chromium_headless_shell-1234` executable was not present in the Playwright cache.
- Root cause: The installed Playwright package version and the locally cached bundled browser revisions were out of sync.
- Attempts: Launched the default Playwright Chromium target once.
- Solution: Reused the installed system Google Chrome executable through Playwright instead of downloading or assuming a matching bundled browser.
- Verification: The replacement run opened the requested frozen-spawn URL, produced `output/playwright/geometric-vista/fov-54.png`, returned complete runtime telemetry, and closed normally with zero page or console issues.
- Prevention rule: In this local workspace, resolve a known installed browser executable before visual QA rather than assuming Playwright's version-specific browser cache is populated.
- Status: resolved

## 2026-08-25 · Minified bundle did not preserve the computed FOV telemetry literal

- Task: Verify that the restarted production service contained the new 54–60° camera configuration.
- Stage: Production asset inspection.
- Expected: A static text search of the minified JavaScript would find the full `54-60deg-vertical` dataset value.
- Observed failure and evidence: The production HTML returned the new `index-Bsr-fo_A.js` asset, but the literal search exited without a match.
- Root cause: The source builds the dataset string from two constants, and the minifier preserves it as a runtime expression rather than the exact combined text literal.
- Attempts: Searched the minified output once for the fully evaluated string.
- Solution: Verify computed telemetry at the real browser/runtime boundary instead of assuming its serialized minified representation.
- Verification: A disposable browser opened `http://127.0.0.1:43177/` and read `scaleFov=54-60deg-vertical` directly from the live document alongside the real six-axis sensor state; console issues were zero.
- Prevention rule: Test computed production configuration through runtime behavior or DOM telemetry; static bundle string searches are valid only for values known to remain literal.
- Status: resolved

## 2026-08-25 · Scale-correct dense cloudlets regressed frame pacing

- Task: Replace oversized cloud references with a dense low cloud ruler beneath the enlarged hero summit.
- Stage: First monumental-composition browser pass.
- Expected: The new 80–140 m cloudlets should preserve the previous sub-20 ms P95 frame pacing while improving perceived mountain scale.
- Observed failure and evidence: `output/playwright/monumental-scale/pass-1.png` achieved the intended looming composition with no black occluders or console issues, but runtime telemetry reported `frameP95=32.30 ms`, `frameP99=36.20 ms`, and 77 sampled frames over 25 ms.
- Root cause: The low cloud belt increased from 36 to 54 puffs per cell while every puff still used the same 14×10 sphere mesh as the large sparse clouds, substantially increasing transparent geometry and overdraw.
- Attempts: Increased cloudlet density and reduced their physical scale without first separating their geometry budget from the high cloud volumes. A dedicated 8×6 low-cloud sphere improved one sample to `frameP95=27.60 ms`, but still missed the threshold. Replacing the hero terrain's standard material with Lambert then regressed to `frameP95=29.40 ms`, proving that the terrain material was not the useful optimization boundary; that visual-risking change was reverted. Reducing each cell from 54 to 36 puffs still measured `frameP95=28.20 ms`, so transparent overlap remained above budget.
- Solution: Keep the dedicated low-segment cloud geometry and proven terrain material, then cap each of the 28 world-space cloud cells at 24 overlapping puffs. Slightly wider individual cloudlets preserve each cumulus silhouette while cutting the low-belt transparency layers by 56% from the rejected first pass.
- Verification: `output/playwright/monumental-scale/pass-5-cloud-budget.png` preserves the looming terrain and low cloud ruler without black occluders. The repeated 1600×1000 browser sample reports `frameP95=17.70 ms`, `frameP99=17.90 ms`, `frameMax=19.50 ms`, zero frames over 25 ms, and zero console issues. The real production page independently reports `frameP95=17.20 ms`, `frameP99=17.60 ms`, and one sampled frame over 25 ms while the six-axis sensor bridge is live.
- Prevention rule: When increasing atmospheric instance density, hold total triangle and transparency-overdraw budgets constant before evaluating appearance.
- Status: resolved

## 2026-08-24 · Vertical voxel waterfalls read as floating cyan poles

- Task: Build an authored giant-scale vista route with readable scale anchors.
- Stage: First browser visual acceptance pass.
- Expected: Kilometre-scale waterfalls should cling to cliff faces and establish mountain scale.
- Observed failure and evidence: `output/playwright/vista-hero1.png` shows several thin, perfectly vertical cyan columns detached from the visible slopes.
- Root cause: The legacy waterfall instances used hand-entered world positions and a straight vertical stack instead of sampling and following the procedural terrain surface.
- Attempts: Enabled the existing hidden waterfall meshes to test whether their scale anchors were already usable.
- Solution: Replaced the vertical stacks with two terrain-sampled cascades that follow the actual slope, break into sections, and use restrained white-water colors.
- Verification: `output/playwright/vista-hero7.png` and `output/playwright/vista-final.png` show slope-bound cascades without the former detached cyan poles; the browser console reports zero errors.
- Prevention rule: Never use a landmark as a scale cue until its physical contact with the generated terrain is verified from the player's camera.
- Status: resolved

## 2026-08-24 · Coarse rock arch read as an artificial rectangular gate

- Task: Create canyon occlusion and a composed reveal of the hero mountain.
- Stage: Second browser visual acceptance pass.
- Expected: A near geological arch should merge with the canyon and briefly frame the massif.
- Observed failure and evidence: `output/playwright/vista-hero2.png` shows an almost black, coarse block goalpost that dominates the view like a constructed portal.
- Root cause: The arch used too few 100–140 m blocks, a dark single material, and an overly regular full-ring silhouette.
- Attempts: Built a 21-block full arch, then increased segmentation and lightened the material; both versions still read as separate props.
- Solution: Removed the independent arch completely and moved the reveal into the physical gateway terrain by varying the canyon corridor width with route depth.
- Verification: `output/playwright/vista-hero5.png` through `output/playwright/vista-final.png` contain no portal-like prop; framing comes from continuous terrain on both sides.
- Prevention rule: Foreground framing geometry must support the hero landmark; if its silhouette reads as a separate prop, it is not a valid vista device.
- Status: resolved

## 2026-08-24 · Foreground canyon competed with the hero mountain

- Task: Establish a single dominant five-kilometre hero massif.
- Stage: Moving-route browser acceptance pass.
- Expected: Nearby canyon walls should create parallax and occlusion while the distant snow massif owns the skyline.
- Observed failure and evidence: `output/playwright/vista-hero4-reveal.png` shows near walls with almost the same apparent and authored kilometre scale as the hero mountain, flattening the hierarchy.
- Root cause: Gateway formation peaks were authored at 1,280–2,100 terrain blocks (roughly 2.6–4.2 km), so the entire view was made of competing giants.
- Attempts: Narrowed the corridor and removed the separate framing prop.
- Solution: Reduced close gateway relief to roughly 0.8–1.5 km, moved the five-kilometre massif closer, and preserved steep close faces and fast parallax.
- Verification: `output/playwright/vista-hero6.png` shows one broad snow massif owning the skyline; `output/playwright/vista-final.png` shows that same massif filling the view after a sustained approach, with individual trees still readable on its lower face.
- Prevention rule: Scale hierarchy requires at least an order-of-role distinction: near frame, midground reference, and one dominant hero landmark cannot all share the same maximum elevation.
- Status: resolved

## 2026-08-24 · Vista passed visually but automated frame pacing failed

- Task: Deliver a smooth giant-landscape flight route without world stutter.
- Stage: Browser runtime telemetry after the visual pass.
- Expected: The scenery remains fluid while terrain streams and the aircraft moves.
- Observed failure and evidence: Playwright reported `frameP95=138.40 ms`, `frameP99=272.80 ms`, and 238 of 240 sampled frames over 25 ms in the automated browser.
- Root cause: The water reflection doubled the world render; synchronous close-chunk generation, full-ring terrain light baking, and a 68k-candidate scenic-tree rebuild produced periodic main-thread stalls.
- Attempts: Removed the reflection and reduced terrain budgets, then isolated the remaining 400+ ms spike to the synchronous scenic-tree refresh.
- Solution: Switched water to a single-pass procedural material, removed redundant full-ring CPU light baking, spread close chunks across frames, and made tree streaming sparse, double-buffered, and incremental.
- Verification: A fresh Playwright 180-frame sample measured `p50=33.3 ms`, `p95=35.1 ms`, `p99=35.3 ms`, `max=35.3 ms`, with zero frames over 50 ms. The automated browser is capped near 30 fps; no periodic stall remained. Console errors and warnings: zero.
- Prevention rule: A clear screenshot is not a smooth flight; every major scenery pass must include frame-pacing evidence.
- Status: resolved

## 2026-08-24 · First geometric outcrops rendered as black mountain holes

- Task: Replace the flat-looking massif with physical sun-catching rock relief.
- Stage: First geometric-vista browser screenshot.
- Expected: Embedded ledges and buttresses should add readable surface depth without reintroducing black occluders.
- Observed failure and evidence: `output/playwright/geometric-vista/pass-1.png` shows scattered near-black dodecahedral patches on the snow and stone faces.
- Root cause: The first outcrops were too thick, used an overly dark shadow palette, and relied on a standard material whose unlit facets fell below the safe landscape luminance.
- Attempts: Added 760 terrain-normal-aligned dodecahedral outcrops; then reduced their thickness, raised their luminance, excluded snow, switched to Lambert light, and finally inherited the sampled terrain color. Every variant still produced detached dark shards from some view angles.
- Solution: Disabled the separate outcrop layer completely. Physical relief now comes from the eroded, flat-shaded terrain mesh itself, so every visible rock face remains part of continuous land geometry.
- Verification: `output/playwright/geometric-vista/final-no-black.png` and `output/playwright/geometric-vista/final-standalone.png` show no black outcrop shards. Browser console errors and warnings: zero.
- Prevention rule: Every new geometric relief layer must be checked from the flight camera for minimum face luminance and physical contact before it can remain in the vista.
- Status: resolved

## 2026-08-24 · Solid cloud pass read as floating boulders

- Task: Replace camera-facing cloud sprites with true three-dimensional volume.
- Stage: First geometric-vista browser screenshot.
- Expected: Clouds should show parallax and self-shading while remaining soft atmospheric forms.
- Observed failure and evidence: `output/playwright/geometric-vista/pass-1.png` shows sharply faceted, opaque cloud puffs that resemble enormous suspended rocks.
- Root cause: Icosahedral puff geometry, flat shading, high opacity, and oversized high-cloud scales made the clouds materially identical to stone.
- Attempts: Replaced point sprites with instanced low-poly icosahedra, then rejected the first screenshot instead of accepting the new geometry merely because it was three-dimensional.
- Solution: Rebuilt puffs as smooth sphere geometry, added view-angle edge fading, lowered opacity, reduced puff scale, increased overlap, moved the bank below the summits, and disabled the remaining camera-facing mist shelves.
- Verification: `output/playwright/geometric-vista/final-standalone.png` shows soft, depth-tested cloud volumes below and beside the summits without the former suspended-boulder silhouette. Dataset reports `instanced solid cloud volumes / no camera-facing cloud sprites`; console issues: zero.
- Prevention rule: Three-dimensional clouds still require a distinct visual material language: smooth normals, restrained opacity, pale emissive fill, and layered overlap.
- Status: resolved

## 2026-08-24 · Playwright CLI wait command used the wrong run-code form

- Task: Capture a deterministic flight-view visual acceptance screenshot.
- Stage: Browser QA setup.
- Expected: Pause the page for 2.5 seconds before capture.
- Observed failure and evidence: The CLI returned `SyntaxError: Unexpected identifier 'page'` for a raw `await page.waitForTimeout(...)` expression.
- Root cause: This CLI build expects `run-code` input as a callable page function rather than a top-level awaited statement.
- Attempts: Issued the statement form documented by the generic workflow reference.
- Solution: Use the session's ordinary command latency for the initial screenshot, then use the callable form when an explicit wait is required.
- Verification: `pass-1.png` was captured successfully and the console contained zero errors or warnings.
- Prevention rule: For this installed Playwright CLI build, pass a callable function to `run-code` instead of a raw awaited statement.
- Status: resolved

## 2026-08-25 · Accumulated Playwright sessions fell back to blank pages

- Task: Repeatedly compare the same frozen spawn view while tuning clouds and geology.
- Stage: Visual QA iteration.
- Expected: Each reload should retain the game page for screenshot and telemetry reads.
- Observed failure and evidence: Several CLI sessions returned `about:blank` after resize, reload, or a later evaluation even though the local server remained healthy.
- Root cause: Multiple headed Playwright daemon sessions and an older `stress-qa` Chromium process were left alive concurrently; the persistent CLI page handles became unreliable under the accumulated GPU/browser state.
- Attempts: Reused sessions after reload and created additional named sessions, which increased the stale-browser count.
- Solution: Closed the named sessions, terminated the orphaned QA daemon, and ran final telemetry in one standalone Playwright process that opened, waited, captured, measured, and closed atomically.
- Verification: The standalone run stayed on the requested URL, produced `final-standalone.png`, reported zero console issues, and returned complete frame telemetry.
- Prevention rule: Use one disposable browser process for heavyweight WebGL visual acceptance; do not accumulate headed persistent sessions across iterations.
- Status: resolved

## 2026-08-25 · Two source patches initially used stale context

- Task: Add a frozen visual-QA route and disable legacy camera-facing mist sprites.
- Stage: Source editing.
- Expected: Apply the small changes directly to the existing option and atmosphere blocks.
- Observed failure and evidence: Two `apply_patch` calls failed verification because the expected surrounding lines differed from the current file.
- Root cause: The patch contexts were written from abbreviated earlier output rather than freshly reading the exact nearby lines.
- Attempts: Applied each stale multi-location patch once.
- Solution: Read the exact current regions with `sed`/`rg`, narrowed the patches to their real anchors, and applied them successfully.
- Verification: Production build succeeds; `freeze=1` holds the camera for deterministic QA, and the final dataset declares no camera-facing cloud sprites.
- Prevention rule: After large iterative edits, refresh the exact local context before patching a previously viewed region.
- Status: resolved

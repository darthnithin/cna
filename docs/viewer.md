# North Africa viewer

## Watch a live match

With Node.js 24 or later, run `npm ci` once in the project directory. Then start a game.

```sh
npm run watch -- --axis commander --cw scripted --log live.json.gz
```

Open the private link in the terminal. The match starts when the first viewer connects or after five seconds. Open the link in a second tab for an independent view. You can join at any point during play and rewind to setup.

| To do this | Use |
| --- | --- |
| Hold the board while the agents play | **Space**, the pause button or the green **Live** indicator |
| Review earlier decisions | Drag the timeline, press **←** or open the action log with **J** |
| Watch from one side | Choose **Axis**, **Commonwealth** or **All sides** under the eye icon |
| Return to the current position | **Go live** or **End**. The number by the button counts new decisions ahead of you. |
| Keep the camera in one place | Turn off the camera button beside the action log, or pan the map |
| Jump to the score after play ends | **See result**, then **Final** for the breakdown |

The host pauses for 1.6 seconds after non-routine orders so you can follow the action. To run at full speed, add `--watch-ms 0`. Several quick decisions can appear together. Every accepted order remains available on the timeline. Playback speed affects only the recording you are reviewing.

**Keep the link private.** The viewer receives both sides’ records. A perspective changes the display, so a spectator can always switch back to All sides. The host listens only on this computer and accepts no orders over the viewer connection. The [player protocol](playing.md#run-external-agents) stays separate.

After scoring, you can keep watching in the open tab. The link expires when the host exits. To reopen the game later, run `npm run viewer -- --log live.json.gz --out dist/live.html`. If you stop play with Ctrl+C after at least one decision, the requested log contains the accepted orders through that point. You can review the partial game or [resume with an external agent](playing.md#run-external-agents).

## Open a recording

Open `dist/campaign.html` in a current browser. The map, typefaces, miniatures and complete postgame recording travel together. There is no account, server or network request. WebGL 2 gives you the three-dimensional board. A flat map and the records remain available without it.

Choose a recording. Each file contains a whole game, including the opening and the score. To build them from the project root, use Node 24 or later.

```sh
npm ci
npm run viewer
npm run viewer -- --log examples/last-chance.json --out dist/last-chance.html
npm run viewer -- --log examples/western-desert.json.gz --out dist/western-desert.html
npm run viewer -- --log examples/commanders.json.gz --out dist/commanders.html
```

| Recording | Stages | What to follow |
| --- | ---: | --- |
| [The Last Chance](../examples/last-chance.json) | 3 | Air assignments, combat and a convoy transfer in a short game |
| [The Italian Campaign](../examples/western-desert.json.gz) | 60 | The new Commonwealth commander pushes west and establishes two supply dumps |
| [Full campaign](../examples/campaign.json.gz) | 333 | The original scripts on both sides, including the tank battalion below |
| [Commander against commander](../examples/commanders.json.gz) | 333 | A second full war with two new commanders and different late-game decisions |

You can substitute another trusted v2 engine log, plain JSON or gzip. Always give another game its own `--out` path if you want to keep the campaign.

The [portable build](portable.md) can also export a recording with `node dist/cna.mjs viewer --log game.json.gz --out game.html`. It verifies the log from scratch using the bundled engine and writes a standalone page. This works offline on another computer with only Node.js and the built directory. The resulting HTML needs only a browser.

## Follow a tank battalion

1. In the full campaign, press **T** and enter decision **1518**. The movement report lists each counter that reached Emr Eivallis.
2. Select **XX(L) Tank Bn**. The close-up shows the Italian tankette listed in Equipment. The battalion spent 5 fuel points and now has 10. The **Stack** button opens the rest of the hex.
3. Choose **Next unit order** in its record to follow the move to Sollum at **1617**. Fuel falls to 5. **Replay orders** keeps following the battalion. Pause to inspect any change. **Route** fits its recorded journeys to the map.
4. In **Record**, choose **Fuel** on the graph. Each step is a recorded entry, including changes that happened between the unit’s own orders. Gold ticks mark orders. Select an entry to seek there. Horizontal distance counts entries, so long periods with no changes take no space.
5. Press **F** for the entire theater. Choose **A** through **E** to visit one map sheet or press **F** again to return to your previous camera position. **R** returns to the opening area at the current time.

For an air mission, open The Last Chance at **51** and choose the **Me Bf110C** at Fuka. For a supply transfer, go to **95** and compare the convoy’s cargo with the receiving depot. The transfer moves 12 fuel points.

## See how a supply route changes the result

In `western-desert.html`, press **T** and go to **961**. The **2nd Rifle Brigade** crosses from sheet B to A and reaches A2629. At **1048** it builds a dump. Jump to **1321** to see the **1st Company, Fr Mtr Marine** reach A2021, then to **1379** for its construction order. Press **End** and open the final score. The two supplied positions earned the Commonwealth 100 points under §60.82. The [development notes](tournament.md#development-runs) explain why the commander chose this route.

For an endgame decision in `commanders.html`, go to **33482**. The Commonwealth withdraws the **8th Field Artillery Regt** in turn 106. The [scoring rules](decisions/victory.md) explain how voluntary withdrawals enter the campaign result.

## Read the board

- **Red diamonds** mark Axis forces and **blue circles** mark Commonwealth forces in the overview. Neighboring markers combine as you zoom out. Closer in, one miniature represents each side’s stack in a hex. Select a hex for its roster. Choosing a different weapon, aircraft or ship changes the displayed model without changing the game.
- **Bright paths** show the current order. Dotted trails trace earlier movement. A miniature traverses a path only when an explicit movement path exists. Flight and firing arcs join endpoints. They give no information about intervening hexes.
- **Weather** is recorded separately on each of the five joined sheets. Try decisions **465** and **1012** in the full game to compare rain with sandstorms. The atmospheric shading blends across sheet edges for readability. The weather label gives the game condition.
- **Convoys** use the recorded origin and weight class. An empty bed means no recorded cargo. Drums indicate liquid cargo and cases indicate dry goods. Mixed, gun-carrying and undisclosed loads stay under canvas. Read the unit record for exact quantities. Try searching for **German medium trucks** in The Last Chance.
- **Strength** uses active table of organization and equipment points (TOE). A fall in strength can reflect changes of status or organization. It cannot be read directly as casualties or vehicle counts. CP shows spending against the unit allowance. The record separates supplies held for use from cargo in transit. Open the balance at the top for the totals, history and final score in victory points.
- **Perspective** hides opposing orders and private details. Both sides’ data remain available to the spectator. Only give a player the information from its own player port.

## Move through time

Position **0** is the opening. Position **n** is the board after decision **n**. The action log uses the time at which the order was issued. The date over the timeline uses the resulting board clock, so the two can differ at a stage boundary.

The timeline measures decisions. Bars count non-routine orders in each interval. The more active side supplies the color, with gold for the elapsed portion. Drag anywhere along the timeline. Choose **Highlights** for an automatic selection of consequential orders from across the game, **Orders** to skip routine procedures, **Stages** for stage boundaries or **Every action** for every submission. **J** opens the filterable action log. Turning **Follow action** off keeps the camera where you place it.

| Control | Effect |
| --- | --- |
| Drag, scroll or pinch | Pan and zoom |
| Right-drag, or twist and slide two fingers | Orbit and tilt |
| Space | Play or pause |
| ← / → | One decision |
| [ / ] | Previous or next order |
| Shift + ← / → | Previous or next stage |
| Shift + [ / ] | Previous or next turn |
| Home / End | Opening or latest position, including a return to live play |
| / | Find a unit, place, aircraft, ship or hex |
| J / T | Action log or jump to time |
| F / R | Toggle theater or return to opening area |
| Q / E, + / − | Rotate, zoom |
| L / G | Map layers or toggle grid |
| H | Hide or restore controls |
| ? / Esc | Guide or close |

## Verify a build

The [compiler](../ui/reel-source.ts) checks the decision sequence, actors, rolls and terminal state digest by replaying the engine. The [build script](../tools/build-viewer.ts) caches the compressed result locally using the recording, compiler dependencies, data and runtime version. Use `npm run viewer -- --rebuild` to repeat the engine pass. Display-only edits can reuse the same verified recording.

```sh
npm run check
node --test tests/reel.test.ts tests/viewer.test.ts tests/live.test.ts tests/watch.test.ts
node tools/verify-viewer.ts
node tools/verify-viewer.ts --log examples/last-chance.json --html dist/last-chance.html
node tools/verify-viewer.ts --log examples/western-desert.json.gz --html dist/western-desert.html
node tools/verify-viewer.ts --log examples/commanders.json.gz --html dist/commanders.html
```

The [readback check](../tools/verify-viewer.ts) opens the actual HTML, compares every embedded decision and roll with the specified log, then seeks backward across the stages and highlights. It checks the force filters, private views and map positions independently of the build cache. Rendering and gestures still require a browser.

## Sources and modeling choices

This is a playthrough of Richard H. Berg’s *The Campaign for North Africa*. Its decisions and outcome belong to the simulated game. The board follows the [CC0 map and order of battle](../data/README.md) with [engine corrections](audit/). Terrain relief, lighting, markings, poses and headings are interpretive. The artwork and [miniatures](../ui/miniatures/) are built from geometry. No scans, photographs or third-party meshes are embedded.

Ground equipment follows the current counter’s recorded weapon entries where available. Airframes use profiles shared by related types. Ship silhouettes use the schedule and vessel name. Where the recording lacks a specific type, the model represents the class. Each piece is sized for its base, so sizes across classes do not share one physical scale. Colors and detail are approximate. No claim is made about the actual paint or inventory of an individual historical unit.

Visual references include the following collections.

- Truck profiles take cues from the [Fiat 626](https://www.regioesercito.it/pages/fiat626.html), the [Canadian Military Pattern Cab 12](https://www.awm.gov.au/collection/REL31736) and [North African truck photographs and profiles](https://www.o5m6.de/wehrmacht/wm_na_trucks.php). The recording identifies transport classes rather than individual makes.
- Armor and camouflage draw on the [wartime Italian identification manual](https://www.govinfo.gov/content/pkg/GOVPUB-W-PURL-gpo119422/pdf/GOVPUB-W-PURL-gpo119422.pdf#page=137), [Australian War Memorial’s Tobruk photograph](https://www.awm.gov.au/collection/C198904), The Tank Museum’s [A9](https://tankmuseum.org/tank-nuts/tank-collection/a9-cruiser), [Crusader](https://tankmuseum.org/tank-nuts/tank-collection/crusader-iii), [Matilda II](https://tankmuseum.org/tank-nuts/tank-collection/matilda-ii), [Panzer III](https://tankmuseum.org/tank-nuts/tank-collection/panzer-iii-l), [Panzer IV](https://tankmuseum.org/tank-nuts/tank-collection/panzer-iv) and [Grant](https://tankmuseum.org/article/m3-grant-tankfest), and the [Caunter scheme study](https://pocketmags.com/model-military-international-magazine/230/articles/british-military-camouflage-colours-the-caunter-scheme).
- Uniforms and field equipment draw on the [Italian soldier study](https://bmmhs.org/the-italian-soldier-and-the-second-world-war/), [Sikh troops](https://www.awm.gov.au/collection/C30468), [Rolls-Royce armored car](https://tankmuseum.org/tank-nuts/tank-collection/rolls-royce-armoured-car), [Sd.Kfz. 222](https://americanheritagemuseum.org/artifact/german-leichter-panzerspahwagen-sdkfz-222-wwii-armored-scout-car/), [AB 41](https://www.regioesercito.it/pages/ab41.html) and [25-pounder](https://www.awm.gov.au/collection/REL%3A19319).
- Aircraft and vessels draw on the RAF Museum’s [Fiat CR.42](https://www.rafmuseum.org.uk/research/collections/fiat-cr42-falco/) and [Ju 87D](https://www.rafmuseum.org.uk/our-collection/supporting-research/archive-exhibitions/ju-87d/), the [Army and Navy aircraft recognition manual](https://www.ibiblio.org/hyperwar/USN/ref/ONI/ONI-Misc/ArmyNavyAircraftRecogMan.pdf#page=116), [Heritage Malta’s Maryland](https://heritagemalta.mt/explore/martin-maryland/) and [British naval vessel recognition manual](https://www.ibiblio.org/hyperwar/NHC/NewPDFs/USN/ONI%20Recognition%20Manuals%20and%20other%20material/ONI%20201.UK.Naval.Vessels.pdf#page=47).

The generated file includes license notices for Three.js, Preact, Karla, Barlow Condensed, IBM Plex Mono and Source Serif 4.

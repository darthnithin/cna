# Rules decisions and evidence

The engine uses the supplied *The Campaign for North Africa* EPUB for the rules, scenario instructions, examples and press-time Addenda. The [September 1979 SPI correction sheet](https://grognard.com/scans/CNA%20Addenda%20Sep%2079.pdf) is a separate four-page publication. Its last two pages matter for organization and equipment. The [errata index](data/errata/INDEX.md) gives stable `E-` identifiers and includes a later compilation. The [source comparison](docs/audit/errata.md) distinguishes what appears in the September scan from later descriptions.

For a disputed case, check the September sheet against the relevant rule and chart, then the indexed corrections and [community rulings at the imported revision](https://github.com/memoriesadrift/cna/tree/7806771d14d85d92ab0642af46b005781e5dd864/rulings). The rulings carry `R-` identifiers. Distinguish accepted answers from proposals. If evidence still conflicts, record the reading, the alternative and the consequence in the relevant note below. A section number without an E or R identifier refers to a printed rule or an implementation choice for which no directly applicable correction was found.

The [index by source ID](docs/audit/decision-index.md) links all 56 corrections and 156 rulings to these notes. Five rulings were superseded. The index identifies their replacements. This checks citation coverage only. The [implementation audit](docs/audit/errata-coverage.md) lists the tests and their limits.

## Decisions that change play

| Case | Implemented reading | Reason and evidence |
| --- | --- | --- |
| E-001, §11.3 | Sum rating times participating strength, divide by ten, then round half up. | The worked example converts 108 to 11. Literal multiplication in the correction fails that example. [Chart comparison](docs/errata.md) |
| E-015, §§20.63–72 | Use the Commonwealth production table for the planning month. | The September reversal and July example support this over the condensed description. [Forces](docs/decisions/forces.md) |
| E-019, E-020, §§9–10 | Apply the friendly occupation exception when entering enemy control. Construction can exempt road space while still using hex space. | [Movement](docs/decisions/movement.md) and [engineering](docs/decisions/engineering.md) |
| E-030, R-080, §§30.55–59 | Inbound troops reduce supply capacity. At half supply capacity, also reduce troop intake at ports admitting over one stacking point. | [Fleet](docs/decisions/fleet.md) and [shipping](docs/decisions/shipping.md) |
| E-035, §4.43a | Restore 42 RTR with four medium trucks at 28.2 and the 32nd Army Tank Brigade withdrawal at 64.2. | [Reinforcements](docs/decisions/arrivals.md) and [schedule comparison](docs/audit/tables.md) |
| R-108, §63.2 | Score The Long Retreat at 111.1. | Both sheets D and E mark this end date. They take priority over 110.3 in the imported record and ruling. [Calendar](docs/scenarios.md) |
| R-168, §37.42 | Use measured hex distance between on-map locations and chart distances for box links. | [Map comparison](docs/audit/map.md) |
| §34.87 | Award no BR.20s from the ambiguous January 1942 cell. | The printed entry looks like a letter B. [Table audit](docs/audit/tables.md) and [air arrivals](docs/decisions/air-arrivals.md) record the uncertainty. |

## Decision log by subsystem

The separate [Operation Brevity training sheet](docs/decisions/brevity.md) uses only movement and combat on map C. The [two-engine comparison](docs/brevity-comparison.md) exposed a dice-order bug and eight remaining differences. [Judgments B1–B8](docs/decisions/brevity.md#independent-engine-check) record the rule evidence and consequences.

- **Setup and calendar** — [scenario dates and exceptions](docs/scenarios.md), [deployment choices](docs/decisions/deployment.md), [organization and equipment](docs/decisions/oa.md), [ground](docs/decisions/ground.md), [opening stocks](docs/decisions/stock.md), [air deployment](docs/decisions/skies.md), [reinforcements and withdrawals](docs/decisions/arrivals.md), [air arrivals](docs/decisions/air-arrivals.md).
- **Map and intelligence** — [geography](docs/decisions/map.md), [control, ZOC and stacking](docs/decisions/board.md), [paths](docs/decisions/paths.md), [player visibility](docs/decisions/observation.md), [reconnaissance](docs/decisions/recon.md).
- **Operations** — [command](docs/decisions/command.md), [movement](docs/decisions/movement.md), [combat and fallback](docs/decisions/combat.md), [formations and replacements](docs/decisions/forces.md), [prisoners](docs/decisions/prisoners.md), [engineering](docs/decisions/engineering.md), [breakdown and repair](docs/decisions/breakdown.md).
- **Logistics** — [supply](docs/decisions/supply.md), [food and water](docs/decisions/rations.md), [road and rail transport](docs/decisions/transport.md), [shipping](docs/decisions/shipping.md).
- **Air and sea** — [air operations](docs/decisions/air.md), [air combat](docs/decisions/aircombat.md), [fleet](docs/decisions/fleet.md).
- **Adjudication** — [charts and rounding](docs/decisions/charts.md), [victory](docs/decisions/victory.md), [map facts for scoring](docs/decisions/victory-map.md).

## Independent checks

Run `npm run audit` for offline comparisons against checked-in reference readings and invariants. The [source manifest](data/checksums.json) pins the imported files. Its hashes check provenance only. The comparisons check a different question, whether those files agree with the printed material.

| Subject | What was checked |
| --- | --- |
| [Errata](docs/audit/errata.md) | Original sheet against the index. The [implementation audit](docs/audit/errata-coverage.md) links all 56 IDs to code and test evidence. |
| [Map](docs/audit/map.md) | Complete topology, cross-sheet seams, selected visual checks against printed terrain and hexsides, and distance disagreements. A geometric check alone cannot prove the artwork of every hex. |
| [Scenarios](docs/audit/scenarios.md) | Placement, timing, stock and other constraints against the scenario instructions. |
| [Organization and equipment](docs/audit/oa.md) | Independently read unit lines, equipment, stacking and derived strength. |
| [Tables](docs/audit/tables.md) | Independent chart readings, formula comparisons and documented ambiguities. |

An end-to-end replay checks that the same decisions reproduce the same game. It cannot decide a disputed rule. Keep source checks, focused rule tests and full-game tests separate.

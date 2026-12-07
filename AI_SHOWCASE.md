# AI-Powered Workflow Story: an AI agent writes, the JetBrains IDE checks

Fearless Forge was built with an AI coding agent doing most of the typing and PyCharm acting as the independent reviewer that decides when code is good enough. This file shows how that loop worked, with the real numbers from the repository.

## The loop

```mermaid
flowchart LR
  S[Spec + rules in plain text] --> A[AI coding agent<br/>writes code and tests]
  A --> T[Tests<br/>pytest, Vitest]
  T --> P[PyCharm inspections<br/>headless, project profile]
  P -->|findings| A
  P -->|clean| C[Commit]
```

1. **Spec first.** Contest rules, data license limits and the Fearless draft rules were written down before any code (no data in git, aggregates only, picks lock for both teams, bans do not carry over, 2026 First Selection order). The agent worked from that text.
2. **Agent writes code and tests together.** The extraction pipeline, the aggregation, and the framework-free TypeScript core (`app/src/core`) were generated with unit tests next to them. Tests use a synthetic GRID-shaped feed, so the agent never needed to read licensed data into a prompt.
3. **PyCharm as the gate.** The repository is a PyCharm project (`.idea/`): Python 3.15 SDK, source and excluded folders, a shared inspection profile, and run configurations for every step (`Extract GRID feeds` → `Aggregate snapshot`, `pytest: pipeline`, `Web: tests (vitest)`, `Web: build`). After each change the PyCharm inspection engine ran headlessly over the pipeline:

   ```
   inspect.sh <project> .idea/inspectionProfiles/Project_Default.xml <out> -v2 -d pipeline -format json
   ```

## What the IDE caught that the agent and the tests did not

All tests were green when the first inspection ran. PyCharm still reported 21 findings ([run 1](docs/jetbrains/inspection-run-1.md)):

| Finding | Why it mattered | Fix |
|---|---|---|
| 12 × "Shadows name from outer scope" in `aggregate.py` | The agent had nested `team_entry` and `finish_team` closures inside a 200-line function; inner loop variables (`entry`, `champ`, `key`) silently shadowed outer ones. A later edit could read the wrong `entry`. | Moved both closures to module-level functions with explicit arguments. |
| 7 × "Member 'None' … has no attribute `__getitem__`" | Optional first-objective events and CSV index rows were used without an explicit `None` check. | Explicit `is not None` checks and typed loaders. |
| "No overload of `int` matches (Unknown \| None)" | Game clock values could be `None` in partial feed states. | `isinstance` guard before rounding. |
| PEP 8 E203 on a slice | Style only. | `removeprefix` / `removesuffix`. |

Four follow-up runs checked the fixes one by one (21 → 18 → 9 → 3 → 0 findings); the [final run](docs/jetbrains/inspection-final.md) came back with **0 findings**.

Later the same loop was run on the **whole project** (Python, TypeScript/React, CSS, HTML, Markdown): 17 findings → 14 → 0 ([report](docs/jetbrains/inspection-project.md)). The most useful one: 9 CSS selectors PyCharm could not resolve, because state classes were built with template strings, and 3 of them belonged to a UI element that had already been removed. The fix was to express UI state as data attributes (`data-tone`, `data-strength`, `data-state`) with attribute selectors, which both the IDE and a human reviewer can follow.

## Where the agent needed a human-style check from data, not from the IDE

- **Lane order.** The agent first assumed GRID lists players top → support. A check against the data showed the order is often shuffled (all 406 team-games of one LCK split), which had put a support player in the top lane on Cloud9 Kia's roster card. The fix is a joint lane assignment (best of 120 permutations, iterated), now covered by a test with shuffled rosters.
- **2026 First Selection.** Blue side no longer means first pick. The agent's first version keyed first-pick stats on side; the draft order is now read from the sequence and verified on 1,683 drafts.
- **No false precision.** A first fitted model was replaced with a transparent Elo + draft-form estimate because the GRID data license forbids distributing models trained on the data. When the holdout showed that the draft term did not beat team strength alone, the merged win % was removed from the planner; it now shows team strength and per-lane form side by side, and the holdout table stays on the Method page.

## Result

A working tool built end to end in a short window, with a pipeline that PyCharm's inspections pass cleanly, 16 automated tests (6 pytest, 10 Vitest), and every tool step reproducible from the shared run configurations.

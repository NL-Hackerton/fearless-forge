# PyCharm inspection run 4 (after fixes)

Same command and profile as run 1, PyCharm 2026.3.0.2 headless, scope `pipeline/`.

Findings: 0

Changes made in response to runs 1-3: moved nested `team_entry`/`finish_team` closures in `aggregate.py` to module-level functions (12 shadowed-name warnings), made `None` checks explicit for optional first-objective events, typed the CSV index loaders, replaced a slice that tripped PEP 8 E203 with `removeprefix`/`removesuffix`, typed the synthetic feed builder in the tests. The spelling/grammar inspection (Grazie) is disabled in the project profile because it flags domain terms such as "melee".

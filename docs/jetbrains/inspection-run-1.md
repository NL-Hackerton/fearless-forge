# PyCharm inspection run 1 (before fixes)

Command: `inspect.sh <project> .idea/inspectionProfiles/Project_Default.xml <out> -v2 -d pipeline -format json` (PyCharm 2026.3.0.2, build PY-263.7307.351, headless).

Findings: 21

| Inspection | File | Line | Description |
|---|---|---|---|
| GrazieInspection | aggregate.py | 217 | This French-borrowed phrase usually has diacritics |
| PyShadowingNamesInspection | aggregate.py | 246 | Shadows name 'team' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 247 | Shadows name 'entry' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 249 | Shadows name 'entry' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 366 | Shadows name 'entry' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 367 | Shadows name 'macro' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 373 | Shadows name 'by_game' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 374 | Shadows name 'bucket' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 374 | Shadows name 'stat' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 395 | Shadows name 'champ' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 400 | Shadows name 'champ' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 404 | Shadows name 'key' from outer scope |
| PyShadowingNamesInspection | aggregate.py | 408 | Shadows name 'champ' from outer scope |
| PyTypeCheckerInspection | aggregate.py | 374 | Expected an iterable, got 'SupportsDunderLT\[Any\] / SupportsDunderGT\[Any\]' |
| PyUnresolvedReferencesInspection | aggregate.py | 354 | Member 'None' of 'Unknown / None' does not have attribute '__getitem__' |
| PyUnresolvedReferencesInspection | aggregate.py | 355 | Member 'None' of 'Unknown / None' does not have attribute '__getitem__' |
| PyUnresolvedReferencesInspection | aggregate.py | 355 | Member 'None' of 'Unknown / None' does not have attribute 'get' |
| PyUnresolvedReferencesInspection | aggregate.py | 356 | Member 'None' of 'Unknown / None' does not have attribute '__getitem__' |
| PyUnresolvedReferencesInspection | aggregate.py | 359 | Member 'None' of 'Unknown / None' does not have attribute '__getitem__' |
| PyUnresolvedReferencesInspection | aggregate.py | 361 | Member 'None' of 'Unknown / None' does not have attribute '__getitem__' |
| PyUnresolvedReferencesInspection | aggregate.py | 485 | Member 'None' of 'str / None' does not have attribute 'splitlines' |

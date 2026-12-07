# PyCharm inspection, whole project

Command: `inspect.sh <project> .idea/inspectionProfiles/Project_Default.xml <out> -v1 -format json` (PyCharm 2026.3.0.2, headless), whole project: Python pipeline, TypeScript/React app, CSS, HTML and Markdown.

| Run | Findings | What they were |
|---|---|---|
| Whole project, first run | 17 | 9 CSS selectors PyCharm could not resolve (state classes built with template strings, plus 3 selectors left over from a removed win-% bar), 4 over-long sentences in docs and a docstring, 2 unresolved script paths in `index.html`, 2 Markdown link-label false positives in a report table |
| Second run | 14 | Moving the state classes into object literals did not help: PyCharm still could not resolve them, and the test file had an unused local |
| Final run | 0 | State is now expressed with data attributes (`data-tone`, `data-strength`, `data-state`) and attribute selectors; dead selectors removed; long sentences split; script path made relative; brackets escaped |

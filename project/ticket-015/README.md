# Ticket 015: Provide a wllama engine factory for the System One adapter

- **ID**: ticket-015
- **Owner**: unresolved:human
- **Status**: IN_PROGRESS
- **Workflow state**: EDIT
- **Created**: 2026-12-24

## Goal and scope

`createSystemOneAdapter` needs an `engineFactory`, but the lab did not provide one.
Add a factory for wllama's `createSystemOne` and export it. Correct the runtime
version in the model manifest from `wllama/2.3.x` to the packaged `wllama/4.1.0`.

## Acceptance criteria

- [x] AC-01: `app/index.mjs` exports `createWllamaEngineFactory`.
- [x] AC-02: The real `d1-omni-600m` model selects the right action in Chrome and abstains on an unrelated question.
- [x] AC-03: A failed or cancelled load stops the runtime.
- [x] AC-04: A test keeps the manifest version equal to the version in `build.py`.

## Tracking boundary

This directory contains the minimal reviewed intent. Optional participant prose
and raw command logs are not required delivery output.

<!-- ticket-radar:start -->
## Ticket Radar

Initial planned-scope estimate; advisory only, not execution or merge approval.

| Measure | Initial assessment |
| --- | --- |
| Impact score | 60/100 |
| Complexity | L |
| Estimated effort | 63 min |
| Planning budget | 30 min |
| Split recommended | yes |

Diagnostics: RADAR-ACCEPTANCE-MISSING, RADAR-BUDGET-EXCEEDED.
<!-- ticket-radar:end -->

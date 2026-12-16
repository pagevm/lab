# Ticket 004: Import verified external GGUF files and publish the Onitok download catalog

- **ID**: ticket-004
- **Owner**: unresolved:human
- **Status**: IN_PROGRESS
- **Workflow state**: PUBLICATION
- **Created**: 2026-12-16

## Goal and scope

SESSION_EXECUTION_AUTHORIZATION for user-requested direct browser import from external model sites and a separate model, application and tool catalog on download.onitok.com. Owner approved exact HTTPS and catalog publication after Plesk plan. Keep artifacts external, private repo and previous releases for rollback.

## Acceptance criteria

- [x] AC-01: Manually confirmed HTTPS imports support multiple origins, cancellation, limits, GGUF checks and pinned digests.
- [x] AC-02: Publishable standalone download catalog links directly to original sources and opens the Lab with a selected model. No hosted weights.
- [x] AC-03: Verify browser flows, offline regression, release manifests and links.

## Tracking boundary

This directory contains the minimal reviewed intent. Optional participant prose
and raw command logs are not required delivery output.

<!-- ticket-radar:start -->
## Ticket Radar

Initial planned-scope estimate; advisory only, not execution or merge approval.

| Measure | Initial assessment |
| --- | --- |
| Impact score | 52/100 |
| Complexity | M |
| Estimated effort | 51 min |
| Planning budget | 30 min |
| Split recommended | yes |

Diagnostics: RADAR-ACCEPTANCE-MISSING, RADAR-BUDGET-EXCEEDED.
<!-- ticket-radar:end -->

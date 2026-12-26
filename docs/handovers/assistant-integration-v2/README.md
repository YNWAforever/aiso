# AISO · Weekly review integration handover v2

**Start with [CODEX_PROMPT.md](CODEX_PROMPT.md)** for the first implementation sprint. This folder is the public edition of the handover. Its provider is fictional and runs entirely offline. The ZIP alongside these files contains the same materials for download.

**Goal** — let an authorised user inspect a weekly search and business summary, review one suggested action and return later to see the decision. Keep customer evidence and business figures within AISO.

| File | What to use it for |
|---|---|
| [Implementation plan](IMPLEMENTATION_PLAN.md) | Scope, file map, permissions, data model and acceptance criteria |
| [Field mapping](CUSTOMER_SETUP.md) | Pilot readiness and the five values that can cross the simulated boundary |
| [Adapter contract](ADAPTER_CONTRACT.md) | Local test interface, status rules and error handling |
| [Acceptance checklist](CHECKLIST.md) | Tests and handoff evidence |
| [Weekly review procedure](skills/weekly-search-review/SKILL.md) | The action selection rule |
| [Future product check](skills/check-product-claim/SKILL.md) | A later use case, excluded from this sprint |

## Reproduce the reference behaviour

Use the repository’s Node.js 24.x runtime. Run these commands from this folder. No install, network, real credentials or database is required for the demos.

```sh
node --test demo/bridge.test.mjs demo/provider.test.mjs
node demo/bridge.mjs
node demo/provider.mjs
```

The first 37 tests cover the local review. Another 30 cover the fictional adapter. Compare the demos with `fixtures/expected-draft.json` and `fixtures/expected-provider.json`. All data and identifiers are synthetic. The fake clock is fixed. The manifest covers the extracted materials except the manifest itself and the separately packaged ZIP.

This folder contains examples and a plan. The application does not import the examples. No external provider has been exercised.

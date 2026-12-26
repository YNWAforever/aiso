# Acceptance and completion record

Run the reference checks in [README.md](README.md) and record application checks separately. Every item below needs application-level evidence before release.

- [ ] Default-off mode leaves the existing interface, scanner and published reports unchanged.
- [ ] Two accounts and two brands cannot see one another’s jobs or drafts. Suspended members and changed grants lose access.
- [ ] Wrong decision, artifact kind, stored hash, time window or domain prevents release.
- [ ] Quiet day, missing day, mixed currencies, zero presence, unavailable classification and limited sample have distinct outcomes.
- [ ] The local panel explains the 18 of 30 example and 2 unknowns without attributing conversions to AI.
- [ ] The simulated adapter receives five counts only. No tool names or targets can be chosen by a prompt.
- [ ] Duplicate clicks and worker races create at most one job. Timeouts, unknown states and invalid acknowledgements never cause automatic resubmission.
- [ ] A revoked grant stops dispatch and prevents stale draft access after completion.
- [ ] Unsupported results do not render. The private draft never enters print, sharing or exports.
- [ ] English and zh-HK reviewers can inspect evidence, accept for review, return or dismiss and see persisted state on reload. No third-party write follows.
- [ ] Rollback disables the feature without deleting existing reports.

## Repository checks after implementing

Read the current scripts and `docs/development.md`. From the repository root run the relevant focused tests and the following offline checks using Node.js 24.x. Set `CI=1` for unit tests to enforce the repository fetch guard.

```sh
npm run typecheck
npm run lint
npm run audit:text
CI=1 npm run test:unit -- --maxWorkers=4
```

In PowerShell set `$env:CI='1'` before running `npm run test:unit -- --maxWorkers=4`. Do not run scripts that provision or modify a hosted database. Report unrun tests and any known baseline failures explicitly. The standalone examples are not a substitute for application, database or UI testing.

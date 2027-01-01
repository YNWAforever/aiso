# Source and disclosure worksheet

Use synthetic examples for the sprint. Do not record real names, contact details, credentials or private configuration here.

| Decision | Fixture | Requirement for any later pilot |
|---|---|---|
| Scope | One fictional store and two landing paths | Verify brand, client, source owner and canonical paths. |
| Period | Seven completed days ending 20 December 2026 | Record reporting timezone, source lag, quiet days, late changes and closure rules. |
| Totals | One currency and one final row per page per day | Reconcile source controls. Prevent duplicate or overlapping feeds. Missing values cannot be assumed to be zero. |
| Approval | Approved report and matching version plus separate permission | Identify the report approver, release owner, expiry, retention and revocation procedure. |
| Decision | One search editor action | Agree who may review, return or dismiss it. There is no automatic publication. |

## Field preview

| Data | AISO private review | Simulated provider input |
|---|---|---|
| Contacts, visitor records, raw orders and cookies | Exclude | Exclude |
| Agreed daily totals and business figures | Local only | Exclude |
| Search performance and reporting dates | Local only | Exclude |
| Source URLs, answer text, prompts, report and account identifiers | Existing access rules | Exclude |
| AI visibility | Display numerator, denominator and unknowns | Only `present`, `classified`, `unknown`, `included` and `available` |

For source onboarding use the existing daily analytics format described in `docs/integrations/outcomes.md`. A raw CRM export cannot supply the required analytics fields by itself. Do not submit the fixture batch to an API.

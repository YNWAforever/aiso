---
name: weekly-search-review
description: Select a single evidence-backed review action from five approved AISO visibility values. Use for a private weekly search and business briefing.
---

# Weekly search review

Accept a single approved projection with `present`, `classified`, `unknown`, `included` and `available` only. The host must decode the reviewed input mapping before invoking this procedure. The host owns identity, access, selection, cost and provenance. Use only one input. Never request a broader role or additional records.

1. Require validated counts. Dates and business data stay in AISO. The host must check the grant, exact report, version, freshness, business reconciliation and search coverage. If the host cannot supply approved facts, return control to the workflow with a hold. Do not create a recommendation.
2. Check `classified + unknown = included` and `included ≤ available`. Treat unknown answers separately. If classified is zero, require a null present value. Otherwise present is an integer from zero to classified.
3. Select the first applicable action in this order.

| Condition | Action |
|---|---|
| No classifiable answer | `CHECK_CLASSIFICATION` |
| Fewer included than available | `CHECK_SAMPLE` |
| Present fewer times than classified | `REVIEW_UNMENTIONED_ANSWERS` |
| Otherwise | `REVIEW_CITATION_EVIDENCE` |

4. Return exactly one object matching the contract. For the synthetic fixture the response is shown below.

```json
{"action":"REVIEW_UNMENTIONED_ANSWERS","evidence":["visibility"],"owner":"search_editor"}
```

5. AISO renders metrics and limitations. Do not add prose, a destination or an attribution claim. Never infer a missing page, a specific product or a traffic source. Do not dispatch a second agent, edit, publish, message or purchase anything.

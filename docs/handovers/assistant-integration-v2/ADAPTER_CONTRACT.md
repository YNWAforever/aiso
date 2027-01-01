# Offline adapter contract

This is a synthetic provider-neutral example. Its operation names and mock prices are illustrative. No production API is defined by this file. Application code should have a typed server-only port and a fake transport for tests.

1. Resolve one permitted capability and confirm its approved field schema. Recheck the release, owner, expiry and agreed allowance. A missing or mismatched field, permission or budget blocks the adapter.
2. Build the visibility summary from an approved local snapshot. Construct the five fields explicitly. Never spread a source report, agent response or customer-supplied object into a remote request.
3. Claim one job atomically and submit once. Keep the opaque result reference scoped to the installation and approved release. A submission timeout or unusable acknowledgement requires reconciliation.
4. Read the status on the existing job. In the example there are at most six reads. The receipt says the job was accepted. Only an independently checked final result can become a draft.
5. Revalidate the release before reading a result and each time it is displayed. Validate the proposal against [the schema](contracts/proposal.schema.json) and the local action rule. Extra fields, disagreement or foreign references cannot enter a draft.

## Allowed evidence

```json
{"present":18,"classified":30,"unknown":2,"included":32,"available":32}
```

Use nonnegative whole counts with `classified + unknown = included` and `included ≤ available`. When classification is unavailable, `present` is null. Otherwise it is an integer in the range from zero to classified. A sub-sample needs a coverage warning.

## Interpreting states

| State | Action |
|---|---|
| Ready or submitting | Verify scope, claim once, retain claim. |
| Waiting | Read status on the same opaque reference with a bounded delay. No second submission. |
| Failed, held or budget hold | Stop, display a safe reason and preserve private review boundaries. |
| Reconcile | Check the original receipt through an authorised process. Never retry a possible charge automatically. |
| Draft for review | Show the proposal in the private view and use AISO data to render figures. |

The demo ledger and fake clock exercise policy only. Use durable storage and server time for the application. Production authentication, network transport, workflow calls, billing and scheduled polling are outside this example.

# Private weekly reviews

The [Sprint 30 RC2 walkthrough](weekly-review-s30-walkthrough.md) records the local regression results and outstanding human decisions.

Sprint 30 adds [backup reviewer coverage, renewal ownership checks and final UAT](creativemax-final-uat.md) to [pilot operations](creativemax-operations.md). The [release checklist](weekly-review-release.md) and [human acceptance walkthrough](weekly-review-uat-walkthrough.md) remain separate. Both UAT decisions are pending and all providers remain off.

## Access and setup

- `FEATURE_ENTERPRISE_OS=1` and `FEATURE_WEEKLY_REVIEW=1` are both required. The weekly flag defaults off. The database dependencies are the existing enterprise, work-item and visibility schemas followed by migrations 131 through 152 in sequence. Migration `143_weekly_review_actions.sql` adds review metadata to ranking policies, an opaque package identifier to local decisions and an append-only recovery action ledger. The application role can select and insert action events. Existing policies remain manual. Migration `144_weekly_review_validation.sql` adds a nullable decision snapshot to ranking policies and an append-only validation table linked to the exact local sandbox decision. Migration `145_weekly_review_decisions.sql` adds a constrained reason for keep and restore decisions and stores strategy and batch size on new transfer reservations. Existing rows retain nulls. Migration `146_weekly_review_recalibration.sql` adds the nullable original point estimate to the existing forecast ledger. Only adjusted rows have this value. Migration `147_weekly_review_pilot_history.sql` records only versioned, pending follow-ups against a specific validation, with an account-scoped actor and server timestamp. Migration `148_weekly_review_pilot_reviews.sql` adds one independent review per entry. Migration `149_weekly_review_pilot_rechecks.sql` adds the validation-specific comparison code and links each recheck to its earlier review. Migration `150_weekly_review_pilot_assignments.sql` records reviewer assignment history and the effective handover deadline. Migration `151_weekly_review_pilot_operations.sql` supplies the manager queue, records local ownership and renewal actions, and links replacement entries. Migration `152_weekly_review_pilot_coverage.sql` records optional backup coverage and the operation version used for renewal. These migrations were exercised only on disposable local databases.
- An enterprise manager opens Assistant → Connections for an owned brand. When Assistant is unavailable, Executive reports exposes the same control. The manager specifies canonical daily analytics URLs and a single currency. A grant lasts 30 days. The five-count offline simulation needs a separate opt-in.
- An editor or manager selects **Use last full week (UTC)** to fill the existing date fields. The report must pass its existing approval workflow. The review checks the owned artifact, stored hash, active approval, expected domain, preceding complete Monday–Sunday period at generation time, and 72-hour freshness limit.
- Search Console must still be bound to the brand with seven property days. Analytics must reconcile against all approved business totals with one midnight UTC record per agreed page and day, including explicit zeroes. Missing, duplicated, shifted, changed or mixed-currency evidence holds the release.
- An editor or manager requests one recommendation. Active account approvers may accept for review, return, or dismiss it. A changed decision advances the version and appends history. A manager replacing or revoking access stops pending work and blocks prior drafts. Reconnection cannot resubmit the same approved version.

## From acceptance to an outcome

1. An account approver chooses **Accept for review**. Acceptance records a versioned decision and creates no work by itself.
2. An enterprise editor or manager opens the approved report and selects **Create work item**. The server assigns the item to the creator. The initial due date is seven days later or the UTC grant expiry date, whichever comes first. The task, source and private ledger entry commit together under the account lock. A repeat request returns the same item.
3. **Open work item** leads to the brand’s Actions queue. The assigned editor or an enterprise manager can start, complete and measure the review. Each transition requires the current grant revision, acceptance version and item revision. Completion is an editorial milestone. It supplies no deployment attestation.
4. Once a later full week has an approved executive report, select **Check for a later report**. The server looks for the earliest unmeasured eligible week starting after completion, choosing its newest approved artifact. The follow-up must pass the current 72-hour release gate, source controls, domain and Search Console continuity checks. If it is unavailable, the item stays completed. Later report IDs and totals cannot be supplied by a caller.
5. Select **Check for another week** when a subsequent report is available. Each successful measurement freezes the report reference and its local totals. Selecting a week compares that week with the original baseline. The table shows clicks, impressions, sessions, conversions, unknown counts and the change in classified mention rate in percentage points. A limited sample or zero classified answers suppresses the rate comparison. Gaps between measurements are labelled. A missed week never becomes a zero. Changes are descriptive and may reflect differences in samples or other factors.

The 72-hour gate applies to creating new work and choosing a new follow-up. An already accepted item can be tracked after its original report ages out while the same grant, active approver, exact approval, brand and enterprise access remain valid. A replacement grant or decision cannot inherit that item. Changing the decision stops tracking, even if someone accepts the recommendation again. A new report version can start new work.

The private path uses the reserved `agent-recommendation` source and `stored-recommendation.v1` rule on `evidence_work_items` and `work_item_sources`. Generic draft submission still rejects browser-supplied recommendation sources. The weekly queue owns those items separately from the site-edit and change-set flows. Migration 133 adds an append-only event ledger and narrows the existing visibility completion trigger to exclude weekly editorial work. Ordinary work retains its existing trigger behaviour. The private items are excluded from general task links, the platform work directory, and monthly report counts and titles.

## Recommendation effectiveness

The Actions summary covers completed recommendations that still pass the original acceptance, permission and membership checks. Each contributes once, regardless of the number of measurements or the number of cards displayed. The most recent measured reporting period is compared with the original baseline. The summary groups by action and separates higher, unchanged, lower, inconclusive and awaiting results. It does not establish causation.

| Action | Measure |
| --- | --- |
| Review unmentioned answers | Brand mentions divided by classified answers, with full sample coverage in both weeks |
| Check classification | Classified answers divided by included observations, with full sample coverage |
| Check sample | Included observations divided by available observations |
| Review citation evidence | Inconclusive because stored weekly totals do not measure citation quality |

Missing denominators and invalid counts are inconclusive. Items with no follow-up remain pending. The individual work card retains its full sequence of weekly totals and links to the selected reports.

### Recommended priorities

The Actions page ranks up to five recommendations from the current queue. Candidates include the five most recently updated unassigned proposals that still pass the full report and evidence checks, and open work among the 50 displayed items. Returned, dismissed, superseded and completed items do not compete for a place. An accepted item with an existing work record appears only as work.

Escalations come first, then overdue work, then classification and sample gaps, followed by other actions. Each score applies within one group only. It cannot approve, create or transfer work.

- For an action with at least three comparable results, the historical contribution is `(higher − lower) / (comparable + 3)`. Otherwise it is zero. The extra three observations reduce the influence of small samples.
- An editor or manager may choose **Move up**, **Keep here** or **Move down**. The latest vote from each active editor or manager contributes once. The adjustment is `weight × (up − down) / (all votes + 2)`. The default weight remains 0.25. Neutral votes count in the denominator. The screen shows the vote count, adjustment and combined score. The score is an ordering aid, with no probability interpretation.
- The remaining tie-breakers are classified coverage, the share of classified answers missing a mention, earlier date and stable record ID.

`rankFeedback` requires the visible recommendation, grant revision, decision version and the voter's current feedback version. Feedback follows the same accepted decision into work. A new decision or permission starts with no votes. Repeated and stale writes return a conflict.

### Ranking accuracy

On **Start review** the server reads the current top five and stores the selected position, priority, calibrated score and eligible peers with the start event in the same write. Browser requests cannot supply ranks or scores. Earlier starts, items outside the top five and work that has never started have no prediction of their own. A later vote does not change this record.

The screen shows the share of measured starts that improved for first place and for positions two through five. It also counts pairwise accuracy. A pair compares two unstarted work items from the same urgency group with different signals. Date and ID tie-breakers alone are insufficient. The first observation of each still-authorized pair wins. An improvement outranks an unchanged result, which outranks a decline. Only pairs with distinct, comparable outcomes enter the accuracy denominator. Ties, missing results and insufficient measures are listed separately. Fewer than three decisive pairs show a count only. The feedback breakdown counts reversals of an existing evidence order and how often those changes agreed with the eventual outcomes.

Accuracy uses the first recorded measurement after completion. The effectiveness panel continues to use the most recent reporting week. Comparisons are descriptive, limited to selected work under the active grant. They cannot establish causation or independently validate unstarted recommendations.

### Ranking confidence

The approximate 95% Wilson score interval uses decisive pairs in start-event order. A work item can contribute to only one pair in this interval. The first eligible pair reserves both items. Later overlapping pairs still contribute to the descriptive accuracy count. Votes, ties, pending observations and missing measures cannot add independent trials. Without a decisive pair there is no interval.

The screen shows the sample numerator and denominator. With one correct comparison the interval is approximately 20.7% to 100%. The 50% marker represents an even split. When the interval crosses it, the evidence is inconclusive. Work can share source reports and business conditions even when the items are distinct. The interval describes the observed sample and cannot guarantee generalization. No ranking weights, permissions or decisions change automatically.

### Ranking reliability

Expand **How stable is this order?** to see each displayed item's position without votes and its best and worst positions. The server scores the entire candidate set with votes removed, then separately with one higher, unchanged or lower result removed from one action at a time. Each distinct kind of result requires only one check per action. A group falling below three comparable results loses its historical contribution in that check. All checks retain the same urgency bands. The range includes the original position and can extend beyond the first five. Zero history checks means no eligible historical result could be removed. A stable position alone cannot establish accuracy.

For every decisive pair in the first-outcome comparison, the server looks for the most recent reporting week shared by both items and later than both first measurements. Each result is compared to its own original baseline. The panel counts the same relative order, reversals, ties, missing shared weeks and inconclusive evidence separately. A tie or missing measure in that latest common week cannot be replaced with an older favourable result. This comparison leaves the original result, votes and confidence interval intact. No underlying weekly records or peer IDs are added to the aggregate response.

### Ranking validation

When a ranked item starts, each frozen comparison records whether the alternative order without votes was tied, and whether feedback reversed it. The validation panel scores both orders on exactly the same evidence. Both first results must be comparable, decisive and from the same reporting week. The baseline must have a real signal beyond a date or ID tie-break. Each work item contributes at most once, in start-event order. Pairs excluded for missing historical flags, baseline ties, different or missing weeks, or repeated items are counted separately.

The two counts compare the original ranking with the stored alternative. A gain is a correct reversal and a loss is an incorrect reversal. Earlier starts retain their existing accuracy and confidence statistics without fabricating a comparison. The validation panel measures agreement within the observed sample. It cannot attribute a change in business results to voting.

### Ranking gains

Expand the net change in the ranking validation panel to inspect the first reporting weeks that contributed gains and losses. Net gain subtracts losses from corrections. The percentage-point difference divides that count by **all** eligible matched pairs, including unchanged orders. With fewer than three pairs the headline shows the count alone. The approximate 95% Wilson interval in the expanded view uses only pairs where votes actually changed the order. If there were no such pairs, the changed-order interval is unavailable.

The later-week comparison re-evaluates only those changed pairs in their latest subsequent shared week. A change from a correct reversal to an incorrect one counts as a later loss. Ties, missing shared weeks and inconclusive data stay separate. The comparison is descriptive and does not update priority weights or imply that votes caused the outcomes.

### Optimising vote influence

A manager can preview the top five at standard weight (0.25), half weight (0.125), or with votes excluded (0). The preview recalculates the full candidate set and compares each new position with the existing order. A review and confirmation are required. The `setRankPolicy` operation accepts a fixed profile and the current grant and policy versions. Replayed, stale or unchanged settings cannot append another version. A replacement grant starts at standard weight.

The setting changes only the influence of existing and new votes within urgency groups. Work at start records its policy and version with its ranking snapshot. A concurrent policy change prevents recording a stale snapshot. Earlier eligible votes predate the profile setting and are counted under standard weight. Historical approvals, outcomes and positions remain unchanged.

The dashboard suggests reducing the weight one step only after at least five disjoint comparisons changed order across two or more reporting weeks under the active policy version. The upper 95% Wilson bound for the share that helped must be below 50%. At least two later decisive comparisons must be available with losses outnumbering gains. This is a conservative prompt to review the preview. It never changes the shared setting automatically.

### Policy history

Managers see up to ten recent settings in the ranking panel, with their version, author, UTC time and results. Version zero is the initial standard policy. Use **Preview version** to load a past weight into the existing review and confirmation flow. Confirmation appends a new version. Even when a weight is reused, the optimiser starts a separate evidence sample for that version.

Started work counts under the frozen version. Each eligible pair contributes to the policy that recorded its first comparison. The panel shows matched pairs, correct rankings, the stored order without votes, gains and losses. Earlier comparable snapshots without policy metadata belong to version zero. The comparison rules, urgency bands and original scores stay unchanged.

### Scheduled ranking reviews

Select an alternative vote weight and choose a review in 7, 14 or 21 elapsed days. Only periods inside the current permission are offered. The default remains a manual change without a scheduled review. The manager previews and confirms the shared change. `setRankPolicy` saves the selected weight, previous weight, review date and version. It rechecks the deadline against permission expiry.

A due review is a dashboard reminder. No timer changes the ranking. The history keeps each version's results separate. A manager can choose **Keep trial setting** or **Restore previous setting** before or after the review date. `finishRankTrial` accepts a verdict and expected grant and policy versions. The server takes the weight from the saved trial. Concurrent decisions, stale previews and unrelated settings cannot complete it. Each confirmed decision appends a fresh version. An explicit new policy also supersedes the trial. No customer contact is involved.

### Comparing a ranking trial

While a trial is active, starting work freezes the order under the previous weight alongside the trial order. Both orders use the same votes, history and coverage at that instant. The comparison includes only unstarted work of equal urgency in the displayed top five. A zero order indicates a tie under the previous weight. Historical starts lacking this comparison are never reconstructed from current votes.

First results must be comparable, have different directions and refer to the same reporting week. The first eligible pair in start order reserves both items for this comparison. Changing a policy cannot borrow older pairs. The panel shows each setting's correct count, gains, losses and exclusions. Fewer than three changed orders leave the direction unlabelled. This threshold only controls the descriptive label. Keeping or restoring saves a server-computed summary of the evidence read for that decision. Later measurements can change other historical metrics. They cannot change that summary.

### Manager decisions on trials

The decision panel gives guidance when the settings ordered at least five decisive, distinct pairs differently across at least two reporting weeks. It uses the approximate 95% Wilson interval for the trial share of wins among those changed pairs. A lower bound above 50% favours keeping the trial, and an upper bound below 50% favours restoring the previous setting. Overlap with 50% leaves the result uncertain. Historical snapshots without a week count receive no new advice.

Managers choose whether to keep or restore, select a reason and confirm. The evidence option is available only when the chosen decision agrees with the guidance. Continuity and manager judgement remain available either way. A changed preview requires review. The route compares the submitted counts with newly computed counts and records only the server result, reason and manager decision. For compatibility, Sprint 17 callers can still omit both snapshot and reason. Their history contains no attributed reason.

### Ranking outcomes after a decision

For a keep or restore decision, managers can compare items started under the trial with items started under the resulting version. The comparison uses each frozen start version even if several versions have the same weight. Only still-authorised ranked starts count. The first measurement supplies direction. An initial gain is checked against the latest strictly later reporting week. The panel separates retained gains, reversals to baseline or lower and unconfirmed changes. Pending work and incompatible measures never enter the denominator of a measured rate. Compare like actions in the breakdown.

These counts can update as evidence arrives. The decision, recorded reason and snapshot remain unchanged. Comparing the two groups cannot establish that changing the setting caused the outcome.

## Automatic measurement

In **Actions → Weekly follow-up**, an enterprise manager can enable automatic outcomes for the current brand and grant revision. The default is off. **Save settings** records a new policy version under the account lock. Switching off automatic collection leaves manual measurement available. Replacing the grant resets the policy.

After an approved report decision, the enterprise handler registers a bounded post-response check for that exact report and brand. The callback acts under the authority of the manager who enabled the policy. It selects only completed work whose original acceptance, approver and grant remain valid. It cannot generate a new report or call a provider. The recovery sweep can collect a missed measurement while an eligible approved report is still fresh.

Manual and automatic paths share the candidate query, evidence reconciliation and conditional write. Immediately before recording an outcome, the transaction rechecks the selected artifact, policy version, manager role, grant, work revision and unmeasured week. A duplicate worker or manual request cannot overwrite the result. Each pass considers up to 20 items. Failed checks back off for 15 minutes on the same artifact and policy. A new candidate or policy may be checked sooner. Corrected evidence can be collected on the next eligible pass. Expired reports and missing weeks remain gaps.

## Assignments and escalation

Managers can change the owner and UTC deadline of open work in Actions. The assignee must be an active editor or manager from the same account. The deadline must be a calendar date between today and the original grant expiry date. Expiry still takes effect at its exact timestamp. Each assignment change advances the native item revision and appends the actor, time, previous owner and date, and new owner and date to the private ledger. A stale or unchanged submission returns a conflict.

Managers see eligible teammates’ open reviews across all authorized brands in the account. The panel separately counts overdue items, items due today or within the next two UTC dates, and active escalations. **Review transfer** suggests an eligible teammate with at least two fewer open items or a replacement for an unavailable owner. People with overdue items, active escalations or no remaining capacity are excluded. Among the remainder, the suggestion favours fewer open items and then fewer imminent deadlines. A manager must confirm the assignment.

**Team workload → Edit limits** sets the maximum open reviews per member across the account. The default is unlimited. Leave the field blank to remove a limit, enter zero to pause intake, or specify up to 10,000. Only an enterprise manager can save a limit for an eligible member. A lower limit preserves existing work and permits deadline adjustments. New items and transfers check capacity under the same account lock. Completed work frees a slot. Concurrent edits to the same limit require the current capacity version.

An assigned editor or manager may request manager review. The queue also flags work automatically on the day after the deadline or when its owner loses the required role. These conditions are evaluated on read and need no scheduler. Acknowledgement suppresses an unresolved reason for 1, 2, 3 or 7 days, defaulting to 2 days. A different reason can surface sooner. A manager can change the interval without enabling outcome collection. Acknowledgement does not move the deadline or complete the work. No emails, messages or webhooks are sent.

Migration 134 keeps existing work events, replaces the single-event key with a row identifier, and enforces one creation, start and completion per job and work item. New assignments and escalations are unique by item revision. Measurement uniqueness is per reporting week, including measurements created before the upgrade. No historical source is reconstructed.

### Capacity forecast

Managers can expand **Capacity forecast** to model 7, 14 and 28 days. The calculation starts with each person's open reviews across authorized brands. Work due between today and the horizon is assumed to finish on time. Overdue items stay open until someone closes them.

The intake rate uses up to four complete UTC weeks since the earliest active permission. Creation and transfers into the member count once per distinct item per week. A deadline-only change does not increase intake. With insufficient history the historical intake contribution is zero and the UI labels the limitation. The scenario control adds the same number of hypothetical reviews per person per week. Expected intake is rounded up for each horizon. Results compare projected work with the member's current limit, keeping unlimited capacity distinct from a zero intake limit. No scenario is persisted and no assignment is changed.

### Booking time

The owner or a manager can reserve one 30-minute UTC slot for an open item. Choose **Schedule work**, a day and a start on the hour or half hour. **Reschedule** moves the booking in one operation. **Release booking** cancels it. The start must be in the future, on or before the UTC deadline, with the full slot inside the permission window. A booking never changes workload limits, the owner or work status.

`scheduleWork` accepts a UTC start such as `2027-01-04T09:30Z`. `unscheduleWork` omits the start. Both require the current work revision, decision version and grant revision. The account write lock serializes availability checks across brands. A stale plan or occupied time returns a conflict. A transfer, earlier deadline that excludes the booking, completed work, superseded decision or expired grant removes the reservation from the current schedule. The event history stays private.

Current brand bookings link to visible work. Open work whose slot has passed stays visible for follow-up. Only the owner and managers see other brands' current and upcoming reservations, with the member and time but no other brand, work ID or recommendation. No calendar service runs.

### Suggested bookings

Expand **Suggested bookings** to preview time for visible work that is unbooked or whose previous slot has ended. Managers see the current brand's editable queue. Editors see their own items. The default window is 01:00–10:00 UTC on weekdays, corresponding to 09:00–18:00 in Hong Kong. Set different UTC hours or include weekends for this preview.

The planner handles the earliest deadlines first, breaking ties by visible rank and then ID. Each suggestion uses the least booked feasible day for that owner, then the earliest free half hour. Existing bookings across permitted brands and earlier proposals occupy time. An active booking stays in place. Unavailable owners, deadlines and full windows are called out. The calculation uses the server time from the latest refresh and stays in the browser. **Book this slot** sends one ordinary versioned schedule request. The server rechecks the slot, permission, owner and deadline before committing. The preview recalculates after a successful booking.

**Group together** retains deadline and priority order. For each owner it prefers a free half hour between existing bookings, then a slot adjacent to a booking, then another slot on an occupied day. Ties go to the earliest time. The preview shows bookable items, total minutes and the number of contiguous blocks in the proposed bookings. Blocks split at owner and UTC day boundaries. This heuristic leaves existing reservations in place.

For two or more available suggestions, **Review first slots** opens a confirmation for up to ten bookings. Changing the window or plan requires reviewing the resulting group. The server accepts only the exact first group from a fresh computation using the submitted working hours and strategy. The `bookSlots` command uses the current brand and grant revision. It rechecks membership, accepted versions, work revisions, deadlines, permission expiry and conflicts under the existing account write lock. One SQL statement locks the eligible work and writes only when every item qualifies and every owner/time combination is unique. A stale item, an occupied time or a repeated command leaves the entire group unchanged. Single-booking, rescheduling and cancellation controls remain available.

### Comparing schedules

Compare the same visible queue using the existing owners and identical working hours. The preview lists the plans by reviews placed, then fewest reviews with under an hour of buffer, longest minimum buffer and fewest contiguous blocks. Buffer runs from the end of a half-hour review to the earlier of its deadline or grant expiry. A preview covers the whole queue even if a confirmed batch has a lower limit.

**Earliest available** chooses the first eligible free slot. For transfers it considers all eligible recipients before breaking equal times by workload and the existing tie rules. Each selected recipient's load and reservations update the next choice. This is a greedy preview with manager confirmation. The server rejects conflicting strategies and regenerates the exact plan before writing. Existing reservations are retained.

### Booking utilisation

The selected working hours and weekend setting also define capacity for the current UTC date and the following six dates. Only whole future 30-minute slots ending within the active grant count. The percentage uses confirmed bookings divided by those slots. The preview shows proposed bookings separately. Remaining time excludes both confirmed and proposed slots. Expanding a member gives the daily breakdown. A reservation across another brand occupies time without revealing its source.

Managers see eligible assignees and editors see their own work. The projection counts only bookings in the weekly-review system. It cannot measure attendance, time spent, productivity or external calendar availability. Changing the working window remains a local preview and never updates member limits.

### Transfer and book

Managers can review one alternative owner and a half-hour reservation together. The planner considers unstarted work in the current queue with no current or future booking. It keeps the original deadline and the other tentative slots. It considers unplaceable reviews first, then deadline and rank order. It skips members at their intake limit. A move requires an unavailable owner, excess workload, no slot in the selected hours, or a reduction in the difference between open workloads. The target order favours lower open counts, fewer overdue and imminent items, then a stable ID. This is a local heuristic.

The confirmation preview shows only this move under the receiving member. Reviewing or cancelling performs no write. `transferAndBook` accepts only the proposal recomputed by the server for the submitted working window. Under the account lock it rechecks permissions, the grant, accepted decision, work status and revision, deadline, both capacity versions and open counts, current bookings and the destination time. The assignment and booking share a single work revision and commit with both audit records in one SQL statement. If the preview is stale, refresh and review the new proposal. No other suggestion is booked automatically.

### Group allocation

When at least two safe moves are available, managers can review up to five transfers and bookings together using the same working hours and compact or spread strategy. The planner rebalances projected open counts after each proposal. It reserves each new destination time before selecting the next, respects intake limits and leaves the rest of the preview in place. It prevents an owner from both receiving and donating work in the same plan. This greedy approach can leave some feasible moves unselected.

The review shows affected members' before and after workloads, owners, item references, deadlines and reservation times. Previewing or cancelling makes no write. `allocateTeam` accepts only the exact server-recomputed group. `transferAndBook` still accepts one reviewed alternative. Both use the existing account lock, check the entire group's intake against each recipient's capacity, lock the work in stable order and verify grant, decision, work and capacity versions. The statement rejects duplicate work IDs, duplicate owner/time pairs and current bookings. A conflict leaves every assignment and reservation unchanged. Assignment and schedule history share each changed work revision.

### Allocation efficiency

The group preview reports the projected gap between the largest and smallest open workloads and how many reviews gain a slot when the original owner had none. The manager's transfer report covers all authorized paired assignment and booking events in the current grant, including items outside the displayed queue. A transfer requires an actual owner change and a reservation at the same work revision. Standalone bookings are excluded.

Completion is judged against the original UTC deadline. Work transferred again is separated from completed and still-open reviews. The start measure counts reviews started by the end of their original half hour. Its denominator includes elapsed reservations only, excluding those moved, cancelled, shortened or transferred before the slot ended. Replanned counts can overlap with completion categories. These measures describe work events and cannot establish staff attendance.

### Receiving-owner performance

Expand **Transfer outcomes** to see the receiving owners for this brand and grant. Each owner's row reports transfers, completed work meeting the original deadline, starts by the end of unchanged elapsed bookings, median hours or minutes to completion, open and overdue counts, and subsequent changes. Median turnaround uses finished transfers that kept their receiving owner. Reassigned work is separate, while a changed booking can overlap with the other measures. The display orders overdue work first. It does not alter assignments, evaluate attendance or grant access to another brand.

### Allocation advice

For the first eligible review, managers can compare up to three receiving owners in the chosen working window. Each option independently excludes occupied time, unavailable members and intake limits, and retains the review deadline and the other proposed bookings. The preview shows the time remaining from the end of the proposed slot until the earlier of permission expiry and the deadline, remaining intake capacity, and the receiving owner's previous on-time completions where available.

The advice flags less than one hour of remaining time, a final intake slot or existing overdue work. A member's past completion count is context only. The planner does not use that count to decide eligibility. The single-transfer selection does not change the independently reviewed group plan. The server recomputes the alternatives and accepts only an exact match before rechecking the reservation under the account lock.

### Outcomes by scheduling strategy

New transfers record the strategy used for the server-verified plan and the number of items committed together. The manager sees spread, compact and earliest strategies separately. Transfers without recorded strategy remain in a separate historical group. Ordinary reservations are excluded.

Timeliness uses the due date at transfer. A later handoff ends completion credit for the earlier recipient. Only elapsed slots left intact until their end count for start adherence. The first validly recorded measurement after completion is compared with the original counts using the existing recommendation metric. Incomplete or incomparable results remain separate. The strategy panel receives aggregates without work identifiers. These are descriptive cohorts with different workloads.

### Transfer plan advice

The scheduling panel compares three feasible transfer plans using the same queue, availability, grant expiry and capacity constraints. It prefers more transfers that address unavailable owners, missing slots or excess workload, then more placements, fewer buffers below one hour and more time before the tightest deadline. Past results can break a tie only when every tied plan has at least five resolved transfers. The on-time denominator includes late, currently overdue and subsequently reassigned work. Pending work is excluded. An unresolved tie favours the current strategy when eligible.

Selecting a strategy changes the preview only. The existing confirmation procedure regenerates the proposal on the server and checks the group under the account lock.

## Monitoring

**Actions → Weekly review activity** refreshes on focus, every minute in visible tabs and on demand. It counts processing jobs, delayed jobs, uncertain receipts, stopped jobs and drafts awaiting decisions within the release window. The delayed count is a subset of processing. A lease expiry or a queued or waiting state unchanged for two minutes marks a job delayed. Up to ten recent exceptions link to their original reports. The queue prioritises escalations and open work, then recent changes. **My work** filters the displayed set of up to 50 items.

**All customers** opens the manager-only portfolio. The service reads active client brands in the signed-in account, 50 per page. It shows permission health, open work, overdue items, unacknowledged escalations, job alerts, pending decisions and measured items. Permissions expiring within seven days are flagged. A disconnected, invalid or expired grant exposes no work totals. The endpoint `GET /api/dashboard/weekly-reviews?page=0&group=all` accepts one optional page number and one optional group. No caller can select an account or provide a list of client IDs.

The portfolio labels operational health using the first applicable row below. It does not infer business performance from workflow activity.

| Health | Reason |
| --- | --- |
| Action needed | Inactive or expired access, an escalation, overdue work, a job alert or a held measurement |
| Watch | Access expiring within seven days, upcoming deadlines, a pending decision or a missing result for the last full week after completion |
| Setup needed | No weekly permission has been configured |
| No recent activity | No open work, measurements or recent jobs |
| On track | Active access and work with no conditions above |

The manager can select **Save weekly snapshot** on the customer dashboard. POST `/api/dashboard/weekly-reviews` accepts only the `captureHealth` operation and records eligible brands across the account, independent of the displayed page. The authorized recovery sweep also captures health for its configured accounts when time remains. GET is read-only. The first observation for each UTC Monday week and grant revision wins. A repeated capture never overwrites it. Only active or expiring permissions qualify. History is not copied across grant changes.

The portfolio shows up to eight previous observed weeks for the same permission. It compares live health with the immediately preceding UTC week. Only action needed, watch and on track are ordered. A gap, quiet week or first observation has no comparable trend. The current week’s saved observation first appears in history the following Monday.

The existing dashboard endpoint accepts GET `?monitor=1` and the JSON operations `setPolicy`, `setCapacity`, `createWork`, `assignWork`, `escalateWork`, `acknowledgeWork`, `startWork`, `completeWork`, `measureWork`, `takeException`, `releaseException`, `startRecovery` and `checkRecovery`. The session determines account, actor and role. The monitor returns no adapter receipts, prompts, answer text or upstream responses.

### Customer recovery

On the customer dashboard a manager can start recovery for an active or expiring permission with **Watch** or **Action needed** health. The server captures current health and the counts behind it. Any manager on that account can recheck after a signal changes or on a subsequent UTC day. The next check is due within seven days, capped at the permission expiry date. Overdue recovery plans appear first.

Only a live **On track** result records a verified recovery. Quiet or missing data cannot confirm success. A later relapse can begin a new episode. Each record retains its actor, time, original grant and recovery version. Competing writes must present the latest version. A replaced or revoked permission cannot inherit the previous recovery record.

Filters cover all customers (`all`), customers needing a plan (`start`), plans in progress (`active`), plans due today or earlier in UTC (`due`) and verified recoveries (`recovered`). A new warning after recovery moves a customer back to the group needing a plan. In-progress counts exclude due plans. Totals cover the whole authorized portfolio before pagination. The history summary counts plans started, verified recoveries and repeat starts for current grants.

Select up to ten visible ongoing plans and choose **Recheck selected**. The browser sends one versioned `checkRecovery` request per selected brand in sequence. The result separates saved checks, unchanged or stale checks and failures. Successful checks persist independently. Changing pages or filters clears the selection. Only a single-brand action can start a new plan.

### Recommended recovery actions

The manager portfolio displays one suggested action per eligible customer on the current page. It checks current blockers, exceptions, escalations and overdue work first. Where several are active it favours the signal that appeared in more of the latest four recorded past snapshots. Quiet weeks are excluded. Next come due checkpoints, expiring access, remaining measurement and review tasks, opportunities to verify a clear plan, missing evidence and unassigned follow-ups. Within an urgency level, returning warnings get priority.

The panel shows current counts, the previous plan check and recent recurrence where available. Links open the relevant private queue, report or permission settings, or jump to the customer's controls. Recommendations are calculated from authorized data in the current view. They do not start plans, claim exceptions, renew access or confirm health automatically. Missing history does not imply a zero recurrence rate.

### Tracked recovery actions

Choose **Track this action** to take responsibility for a current recommendation. The server recalculates the advice for the authorized brand. It stores the step, current signal count when available, health, manager, time, grant and recovery version. The **Open actions** filter (`group=actions`) counts active actions across authorized customers before pagination. Each brand can have one open action per permission.

A tracked action stays visible even after the warning changes or disappears. **Mark action complete** or **Stop tracking** requires confirmation. The owner can close it. Another manager may close it if the original owner no longer has manager access. The server records fresh evidence for the original step on closure. The latest ten events are visible. The client cannot submit health or overwrite past actions. A duplicate request or stale grant, action version or recovery version conflicts. Replacing or revoking permission hides prior actions.

The action log is separate from health verification. Completing a task neither confirms a recovery nor closes an exception. Use the plan and checkpoint controls for those decisions.

### Action results across the portfolio

The portfolio counts every action start in current active or expiring grants before pagination and filters. Open and cancelled actions are separate. For completions it shows median minutes and compares the same signal at start and close. A positive count reaching zero counts as cleared. Lower nonzero, unchanged and higher counts are separate. Missing counts and quiet observations are unscored.

After an initial improvement and 14 elapsed days, compare the first health snapshot from 168 hours inclusive to 336 hours exclusive after completion with the starting value. A lower value indicates improvement held at that observation. Otherwise the signal returned. Another intervention on the same step before that snapshot, a quiet or missing snapshot, or a measure absent from health history leaves the result unknown. This is observational evidence. Only the existing recovery workflow can verify recovery.

### Durability of action improvements

A lower count at completion opens a follow-up for each measurable step. Compare the first snapshot in each successive seven-day interval beginning on day 7. Mark an improvement as held at days 14, 21 and 28 only when all elapsed intervals to that point contain lower counts. Use half-open windows and the original count throughout. A return to the starting level, another intervention on the same signal or a missing or quiet observation prevents credit at later checkpoints. Unfinished intervals stay pending unless a previous check has already ended the streak. Awaiting reviews and approaching deadlines lack historical counts and remain outside the durability comparison.

### Following individual improvements

Customer rows show the latest improved action per signal unless a new intervention supersedes it. Review the starting, completion and current counts together with the last continuously confirmed checkpoint and next window close in UTC. A quiet current reading stays unavailable. Missing observations break continuity.

The **Held through day 28** filter requires three lower weekly readings and no known return to the original level. **Signal returned** includes a recorded rebound or a current count at or above baseline. These filters apply before pagination and can overlap for different signals on one customer. Portfolio history retains earlier interventions. Replacing or revoking the grant removes those observations from this view.

### Recovery outcomes

The portfolio summary uses every episode for current active or expiring grants, independent of the selected page and group. Mean elapsed time and the share verified within 168 hours use verified plans only. The plan shows how many checks were recorded and which counts changed between its start and latest check. A new episode resets this comparison.

**Recovery over three weeks** evaluates three consecutive seven-day windows starting 7, 14 and 21 days after verification. Windows use elapsed UTC hours, including the start and excluding the end. Each uses its first recorded snapshot. The portfolio reports counts for verified episodes under current grants. The latest recovered plan also shows its checkpoint states and the first pending window.

- **On track** requires a clear snapshot for the current and every preceding window.
- **Setback** means a new plan or a recorded warning occurred after verification through the relevant snapshot. If no snapshot exists the cutoff is now or the window end, whichever is earlier. A setback carries forward without rewriting earlier checkpoints.
- **Pending** means a snapshot can still arrive and prior checkpoints are clear or still pending.
- **Unknown** means a qualifying snapshot was quiet or a window closed without a snapshot. A later clear result cannot fill a gap.

The API preserves the original seven-day summary, where pending and unknown both count as unobserved. Replacing or revoking the grant removes its history from the current view. No checkpoint extends the grant or requests new data. These are operational signals and do not establish financial impact.

### Recovery effectiveness

Expand **Recovery by follow-up ownership** for each checkpoint whose seven-day observation window has fully elapsed. Day 7 therefore first enters this view at day 14, day 14 at day 21 and day 21 at day 28. This avoids comparing early positive results with other plans that still have time to report.

The historical group uses the latest recorded ownership event strictly before the earliest of the first checkpoint opening, a new recovery episode or the first observed setback. A release before the cutoff means no manager was recorded at the cutoff. A later assignment, release or change in role does not reclassify earlier outcomes. Episodes with no ownership history fall into the no-record group. Each group shows sustained recoveries out of all elapsed windows, with setbacks and unknown outcomes separately visible. Results cover current active grants before pagination. Assignment is voluntary, so differences between groups do not measure causation.

### Recovery by opening signal

Expand **Which warning signs return?** for each original warning. Multiple signals on the same plan can contribute to different rows. Each row counts plans started and verified, plus mean time to verification. The first follow-up uses only episodes whose full 14-day period has ended. A repeat requires the same signal in a non-quiet saved health observation within 14 days of verification. The denominator includes only episodes with usable observations. Awaiting decisions, approaching deadlines and other opening conditions are not recorded individually in health snapshots, so their repeat counts are unavailable. The first-check outcome and any repeat during the whole period can differ.

### Relapse prevention

Managers can select **Relapse watch** (`group=watch`) on the customer dashboard. This filter overlaps the existing recovery groups. Counts cover the authorized portfolio before pagination. Only the latest recovered episode on an active or expiring grant qualifies. A new operational warning takes priority and allows a new plan. Other reasons include a recorded setback, missing evidence, no recent activity, a permission window ending too soon, a pending window opening within the notice period (48 hours by default), or a checkpoint ready to record. If the current UTC week already has a snapshot from before the window opened, the next opportunity is Monday, subject to permission expiry.

**Save day check** submits `captureCheckpoint` with the current grant revision, recovery version and day 7, 14 or 21. Under the account lock the server checks the active manager, latest recovered episode, elapsed window, current operational health, previous clear checkpoints and absence of intervening warning observations. The caller cannot supply health or dates. Saving writes a single weekly health observation using the same uniqueness rule as the sweep. A stale view, concurrent snapshot, replaced grant or changed health returns a conflict. A checkpoint cannot redefine a previous recovery, fill a missed window, start a new plan or renew permission.

### Follow-up ownership

Use **Take follow-up** on a verified plan to choose dashboard notice 24, 48, 72 or 120 hours before each pending checkpoint. **My follow-ups** (`group=mine`) includes owned plans even before the notice period starts. **Relapse watch** uses the selected notice period. The filters can overlap. No external notification is sent.

Ownership is bound to the latest recovered version, active permission and first 28 elapsed days after verification. Only the owning manager can change the lead time or release it. The `setFollowup` operation requires the current grant, recovery and follow-up versions. A null lead releases the reminder. Duplicate or conflicting updates return a conflict. If a manager loses the role, the dashboard allows another manager to take over. Starting a new recovery or replacing the grant does not carry ownership forward. All active managers can still save a due checkpoint. Changing the reminder cannot modify health evidence or record recovery.

### Exception ownership

Managers may take an unassigned exception or release one they own. This includes failed, held, uncertain, delayed and budget-blocked jobs and active automatic measurement holds. Unassigned cases appear first. The queue shows up to ten current exceptions and the latest five ownership events per occurrence. The full event ledger remains private and append-only.

Claiming a case does not acknowledge the underlying escalation, clear the alert, resubmit work or suppress a retry. The original job and report links remain available under the existing access rules. A new job state or a replacement measurement candidate starts a new occurrence. An inactive manager no longer occupies a claim. Concurrent claims and stale releases are rejected.

**Exception response** covers all eligible cases beyond the ten displayed rows. Managers can set the first-claim target to 4, 8, 24 or 48 elapsed hours with `setTarget`. The default is 24 hours. Grant and target versions protect concurrent changes. Each occurrence keeps the target in effect at its job update or first measurement hold. A retry of the same held report under the same policy keeps its first timestamp. For holds predating migration 138, the last known retry time minus 15 minutes approximates the start.

Averages use the first claim per occurrence with a known opening time. Longest wait and overdue counts cover cases still waiting for their first claim. A released claim can be unassigned without starting a second timer. Delayed jobs, unconfirmed receipts, blocked jobs and measurement holds each show open, past-target and timed claim figures when available. A later draft event or a measurement for the exact held report is required for a verified result. Closing a job without a draft counts separately.

**First claims by week** shows the current and preceding three UTC weeks for managers. The chart groups the first take per occurrence by claim time. It uses the target at opening, excludes unknown opening times from latency and on-time denominators, and labels partial weeks or weeks before permission. Releasing and reclaiming a case cannot increase the count. Trend aggregates can outlive the 72-hour report window under the same active grant. They return no archived job IDs, report content or member names. The active exception list retains its original release checks.

### Early warnings

The manager panel surfaces up to five current report risks by deadline. A queued or waiting job shows a warning after one minute, before the two-minute delay threshold. A waiting job with five reads shows its remaining poll allowance. An undecided draft appears during the final 24 hours of its 72-hour release. Links reopen the original private reports. The panel also highlights visible unbooked items due today or tomorrow, including work whose previous slot has elapsed.

An occurrence with no first claim enters the warning count once 75% of its original response window has elapsed. The queue puts these and overdue first claims in deadline order, with the claim deadline visible to managers. Claiming resolves this warning. Releasing a claim does not restart the timer. Monitoring remains read-only. Warnings do not claim work, send messages, launch retries or create bookings.

### First-claim workload

The manager response panel counts unclaimed first-response deadlines within 4, 8, 24 and 48 hours. The buckets are cumulative and use the target in force when each occurrence opened. Overdue first responses remain separate. Previously claimed and released cases cannot inflate the forecast. These counts cover all eligible open occurrences, including those beyond the ten listed.

With at least two complete weeks in the four-week trend, the default next-seven-day estimate rounds up the mean first claims per complete week. Fully observed zeroes count. Incomplete and pre-grant weeks are excluded. The observed minimum and maximum are descriptive. With three complete weeks, an additional comparison predicts the last complete week from the preceding two. The local capacity field shows any shortfall against the estimated count. It makes no assignments or settings changes. Historical claims can understate demand when exceptions remain unclaimed. Do not add the deadline buckets to the estimate.

### Forecast validation

Expand **How accurate were the forecasts?** to see a rolling historical test. The manager query counts first claims on up to 28 complete UTC dates within the current permission. It includes observed days with no claims, excludes partial days and never returns individual claim events in this series.

At each eligible UTC midnight the test rounds up the average of the preceding two or three complete seven-day totals, then compares it with the next seven observed days. The benchmark repeats the previous seven-day count. At least 21 consecutive complete days are required. The windows overlap, so these are historical simulations and individual periods are not independent. This tests the weekly rule on moving dates, without pretending these estimates were published at the time.

The panel reports mean absolute error for both methods, signed mean error (estimate minus actual), the number of underestimated periods and total absolute error divided by total observed claims. The percentage is unavailable if the observed total is zero. Validation never writes allocation settings or changes stored outcomes.

### Adaptive first-claim estimates

The response panel compares three methods using the same completed weeks. The standard forecast rounds up the weekly mean. The alternatives use the last full week alone or a rounded-up average of the last two weeks weighted two to one towards the most recent. The method cards show the next estimate and the historical mean absolute error for each option.

Each rolling test scores all three predictions against a later seven-day period. No test uses its future observations to calculate its prediction. To switch away from the mean, at least four completed tests are required, the alternative must reduce average absolute error by at least 0.5 claims and it must beat the mean in more than half the tests. Tied qualifying alternatives leave the mean selected. The selected estimate drives the local capacity preview. The validation history still displays the original mean and prior-week baseline. The selection is recalculated as complete days arrive. Overlapping tests are a short historical comparison, not a guarantee of future accuracy.

### Forecast calibration

Managers can save one seven-day forecast per UTC date and current permission. The period starts at the next UTC midnight. The server recalculates the selected method, estimate and planning range for `recordForecast`, rejects altered values and requires the permission to remain active beyond the end of the observation period. The first save wins across concurrent requests. No forecast is written by a page view.

The range extends the point estimate by the nearest-rank 80th percentile of the selected method's absolute errors in completed historical tests. Its lower endpoint is at least zero. Without tests only the point estimate is available. Historical periods overlap and also inform method selection, so the range is a planning aid with no guaranteed coverage.

A saved forecast stays pending through all seven days. Completed periods use first claims in the original UTC window, including true zeroes. Summary measures are mean absolute error, signed mean error (prediction minus observed) and the number of observations inside their saved range. Coverage excludes point-only forecasts. Grant expiry or replacement hides old observations.

### Forecast reliability

New saved estimates also freeze the weekly-average prediction available at issue time. The server checks both values. Legacy forecasts keep a missing benchmark and cannot contribute to the paired method comparison. The original calibration summary still includes all completed windows.

The reliability panel orders completed forecasts by start date, takes the earliest and then takes only windows beginning at least seven days after the last selected start. It counts excluded overlaps and marks selected dates. This deterministic rule never examines accuracy to choose a window. The comparison reports the selected method's mean absolute error and the benchmark's mean absolute error over the same paired periods, with better, worse and tied counts. Ranges are evaluated only when saved, with separate counts for observations below or above them. A zero actual is counted. Unfinished periods remain pending. Fewer than three non-overlapping periods receive an early-evidence warning.

### Confidence in forecast ranges

The confidence panel selects only fully observed, non-overlapping forecasts that used the currently proposed method and stored a range. Selection starts with the earliest eligible date and advances at least seven days. An approximate 95% Wilson interval describes how often these ranges contained the observed count. A missing range or an unfinished period is not a successful prediction. A method with no completed ranges is unverified.

The panel calls out earlier observations above or below the range. Fewer than three distinct in-range periods receive a limited-evidence message. A capacity preview also computes the extra capacity needed at the upper planning estimate, independently of the point-estimate shortfall. The preview never changes team capacity or the saved forecast. Past coverage cannot guarantee a future result.

### Forecast accuracy by method

The accuracy panel uses the same earliest non-overlapping seven-day windows as reliability, selected before grouping by method. Each method shows exact, low and high counts, mean absolute error and signed bias (prediction minus actual). Wins and losses use only weeks with a saved benchmark. Zero actuals count. For an open window the manager can see first claims to date and whether they already exceed the estimate or upper bound. The first claim per occurrence counts once. Future weeks have no progress and open weeks have no final score. No result changes the selected method or capacity automatically.

#### Transfer plan advice

The scheduling panel compares three feasible transfer plans using the same queue, availability, grant expiry and capacity constraints. It prefers more transfers that address unavailable owners, missing slots or excess workload, then more placements, fewer buffers below one hour and more time before the tightest deadline. Past results can break a tie only when every tied plan has at least five resolved transfers. The on-time denominator includes late, currently overdue and subsequently reassigned work. Pending work is excluded. An unresolved tie favours the current strategy when eligible.

Selecting a strategy changes the preview only. The existing confirmation procedure regenerates the proposal on the server and checks the group under the account lock.

## Monitoring forecast drift

Starting with the non-overlapping reliability sample, take up to four consecutive completed weeks ending within the last seven UTC days. Compare mean absolute error in the latest two weeks with the preceding two. An increase or decrease of at least one first claim flags a change. Two successive overestimates or underestimates trigger a directional warning even when the older comparison is unavailable. The panel shows forecast, actual and signed error per period, recent bias and any change of method. A gap stops the sequence. An incomplete week never enters the calculation.

### Recalibrating the next forecast

Managers can review a one-claim change if the two most recent completed, consecutive windows in the disjoint sample missed in the same direction under the proposed method. The comparison uses original predictions, so a previous adjustment cannot compound. Missing or stale periods, mixed methods, zero errors, opposing misses or a negative proposed value suppress the offer.

A manager may keep the original forecast or confirm the alternate point. The server recomputes the proposal from the current grant and history. Only one choice can be recorded per start date. The saved correction retains the original estimate and weekly benchmark. It has no inherited prediction range. After seven complete UTC days the history compares absolute errors for the original and adjusted points. Estimates and capacity settings never change on their own.

## Background execution and recovery

The private dashboard endpoint is `/api/dashboard/clients/[clientId]/weekly-review`. GET reads the connection or exact review. POST accepts `grant`, `revoke`, `request`, `decide`, `check` and `close`. The legacy `advance` operation can wake the same worker. The dashboard uses read-only polling. Every write requires the current permission revision. Decisions also require the current version. Managers must supply the observed poll count to reconcile.

Local proposals still complete immediately. For the simulator the server commits a unique queued job and returns HTTP 202. Next.js `after()` runs a bounded worker after the response. This works without an open tab. An interrupted callback can leave work for the recovery endpoint.

| State | Recovery behaviour |
| --- | --- |
| Queued | An atomic claim permits a single submission by the original active editor or manager. |
| Submitting or reading | A worker owns a 30-second lease. Stale completions cannot write. An expired lease goes to reconciliation. |
| Waiting | Only the stored receipt can be read. The next read must wait at least one second. |
| Reconcile | A manager may check the same receipt while reads remain, or close without a draft. No automatic resubmission. |
| Held, failed or budget hold | Stop. No result is released. Closing an unresolved job is final for this report version. |
| Draft | The host verified the action, owner and evidence against the approved local counts. |

There are at most six status reads across automated processing and manual checks combined. Each adapter operation has a four-second timeout. An uncertain submission without a valid receipt cannot be retried. Grant changes and job transitions are recorded in the private event log without prompts, answer text or provider responses.

### Recovery endpoint

`GET /api/cron/weekly-reviews` uses the existing cron bearer secret. It rejects query parameters and takes only account UUIDs from the server-side comma-separated `WEEKLY_REVIEW_RECOVERY_ACCOUNTS` allowlist. An empty list disables the sweep. The endpoint uses the original requesting profile, current grant revision and exact release. It processes at most 20 due jobs with a 45-second budget, and returns only counts. The cron ledger records the outcome. There is no new live schedule, hosted queue or call to the other automation routes. Recovery after a lost callback requires a separately configured invocation of this endpoint.

## Private answer excerpts

`FEATURE_CLOSED_LOOP_VISIBILITY=1` enables sample indexing for new seven-day executive reports when weekly reviews are enabled. Manual and scheduled generation preserve the same ordering of up to 500 accepted canonical or retest observations that produced the totals. The index is committed in the same transaction as the report. It stores only scoped identifiers, ordinal, classification and a fingerprint. No prompt or answer text is copied into the report or index.

A verified private draft and current visibility entitlement are required to read excerpts. The answer panel requests `artifactId`, `hash`, `revision`, `group` and a zero-based `page` through the same GET handler. It shows six answers per page, separating missing mentions, mentions and unknown classifications. It reads the original accepted observation and checks its domain and fingerprint. A changed or unavailable answer stays unavailable. It is never replaced by a newer answer. Old reports without an index retain their aggregate evidence link. Answer excerpts never enter the adapter input, print output, public portal or report export.

## CreativeMax MCP preparation

`lib/integrations/weekly-review/creative-max.ts` models two local fixture operations, with an exact input schema for each. The operation names are illustrative. A submission receives only `present`, `classified`, `unknown`, `included` and `available`. A status read receives only an opaque reference. The host rejects changed schemas, nonzero cost, invalid counts, error envelopes, free-text instructions, mismatched references and proposals that conflict with the local decision rule.

The connection panel runs an offline check on load and on demand. Before each operation the local JSON-RPC fixture negotiates the repository’s `2025-06-18` protocol, receives the initialized notification and returns its complete, pinned two-tool catalogue. The adapter validates response IDs, capabilities, schemas, allowance and structured results. A partial list, duplicate or changed tool, error response or foreign ID cannot authorize a result. The fixture has no network transport or live fallback.

Managers can also select **Test offline workflow**. The `diagnose` operation takes no custom input. Four fixed examples check acknowledgements, unique references and the expected action. Three negative cases verify rejection of an additional tool, an expanded input and a mismatched response ID. Negotiation times out after 1.5 seconds and the four-case exercise after four seconds. The diagnostic creates no review jobs. Its private record retains only the actor, scope, timestamp, contract fingerprint, status and counts. Managers see the latest result for the same grant. A changed contract is flagged for retesting.

**Compare a contract file** lets a manager download the normalized offline JSON template and compare a local file up to 32 KiB. The browser checks the protocol, offline mode, zero allowance, capability, output format and both ordered tool schemas. It shows a fixed result category, never the candidate contents. The file is neither uploaded nor saved. It cannot alter server configuration, enable a provider or grant access.

**Check a workflow transcript** compares a normalized JSON file with the same contract and the deterministic action rule. Download the example and use only sample values, with no customer details or secrets. A file can contain one submission and one to six receipt reads. The checker validates exact arguments, unique numeric request IDs, matching response IDs, the unchanged receipt, permitted intermediate states, the final result and the absence of additional content. Only a fixed result category is displayed. The file stays in memory in the browser and cannot execute tools. The size limit is 32 KiB.

**CreativeMax MCP scenario checks** compares a `weekly-offline-suite.v1` JSON file of at most 128 KiB. Include one transcript for each of the four local actions, with distinct synthetic receipt references. Every transcript must pass the same replay, counts, action and contract checks. The result download contains fixed scenario names, verdicts, protocol, format, offline mode, zero spend and `liveVerified: false`. It excludes input values, messages, references and request IDs. No file leaves the browser.

The manager diagnostic also rehearses eight fixed responses through the in-process adapter and worker decision rule. They cover progress to a draft, the six-read ceiling, an unknown state, a foreign receipt, failure, a budget stop, an incorrect recommendation and a JSON-RPC error. Each exercise uses one synthetic submission and checks reference continuity and read count. The adapter requires the exact initialization response and the pinned tool envelope. A mismatch prevents a ready verdict. The revised contract fingerprint marks older diagnostics for retesting.

**Download offline readiness results** exports the current matching diagnostic as `weekly-readiness.v1`. It includes check time, protocol, counts, status, zero spend and `liveVerified: false`. It contains no customer identity, credentials, request, report, receipt reference or vendor endpoint.

**Check a reconnect session** compares a normalized `weekly-session.v1` JSON file of up to 128 KiB. It requires offline mode, zero units, one submission and one to six reads. Each connection includes initialization, a one-way initialized notification, the complete pinned catalogue and a tool call. Numeric request IDs are unique across the file and match their response IDs. The existing workflow check validates the five counts, receipt, intermediate states and final recommendation. A changed catalogue on a later read fails the check. The local adapter also rejects a reply to the initialized notification. Earlier diagnostic fingerprints require a new local check.

The browser downloads a `weekly-session-result.v1` verdict with a fixed status and number of negotiations checked. It never uploads the input, executes the file or echoes incoming IDs, references, URLs, messages or customer data.

**CreativeMax MCP recovery acceptance** provides a downloadable `weekly-acceptance.v1` sample. The browser checks a maximum of 256 KiB containing exactly eight named scenarios. Each scenario replays the approved negotiation before every call, submits only the fixed sample counts, and keeps a unique receipt through the expected reads. Request IDs are unique within each scenario. The intentional mismatched receipt and error envelopes must match their specific test case. A different failure cannot earn a pass. The checker uses the worker's read-state rules for structured replies and verifies the expected reconciliation of an RPC error.

The `weekly-acceptance-result.v1` download contains only the pinned protocol, mode, fixed scenario names and verdicts, aggregate pass status, zero spend and the unverified live flag. The offline checker does not upload files, call a provider, change stored diagnostics or create work.

### Offline release review

A manager uses **Check offline readiness** to create a point-in-time report. `reviewRelease` accepts only the current grant revision. The server checks the active grant, preflight and contract, matching successful diagnostic with all 4 actions, 3 guards and 8 recovery paths, and a diagnostic age under 24 hours. It also runs the built-in action, reconnect and recovery samples, plus negative tests for changed tools, nonzero allowance and live mode. Local files compared in the browser cannot replace this evidence.

**Download release review** exports `weekly-release-review.v1` with eight boolean checks and an explicit `liveRelease: blocked`. A passing review expires at the earlier of the permission expiry or 24 hours from the diagnostic. Recheck after changes. The report contains no customer or actor identifiers, hashes, receipt references or provider credentials. It cannot enable transport, deploy, grant access or authorize spending.

An offline pass establishes compatibility with the fixture only. No external discovery, access token, paid budget or real CreativeMax tool contract has been configured or verified. A future connector will require a reviewed vendor catalogue, explicit identity mapping, allowance, retention policy and reconciliation contract.

### Local sandbox rehearsal

After **Check offline readiness** passes, a manager can choose **Run local rehearsal**. The `rehearseSandbox` operation accepts only the current grant revision. It re-evaluates the release review on the server, including diagnostic freshness, and checks the grant and diagnostic again before returning a result. A missing or stale review cannot start a rehearsal.

The test uses two fixed five-count samples. It creates distinct in-memory receipts, simulates one pending result and one interrupted read, discards the first adapter and completes both reads in reverse order on a fresh adapter. It checks that swapped receipts are rejected, that the two jobs are submitted only once apiece and that all six normal calls negotiate the pinned contract. A separate catalogue change must prevent dispatch. The run has a four-second upper bound and creates no customer jobs or external deliveries.

The `weekly-sandbox-rehearsal.v1` download contains only the protocol, timing, counts, fixed check results and explicit offline status. It omits sample values, job identifiers, receipt strings, credentials and error details. A pass applies only to the in-process fixture. No vendor sandbox is connected. Live release stays blocked.

### Rehearsal history

A completed local rehearsal appends the verdict, operation counts, actor, diagnostic, grant and timestamp under the account lock. Neither requests nor provider receipt strings are retained. A repeated version cannot save another run. The manager panel shows up to five runs for the current diagnostic after reload. The two most recent results must both pass for the repeatability indicator. That indicator describes only local sample consistency.

A fresh, passing release review allows download of the `weekly-sandbox-history.v1` summary. It omits identities and payloads and retains the blocked live release state. A new diagnostic starts a separate history. Revoked permissions and mismatched contracts cannot expose previous runs.

### Human acceptance of local sandbox evidence

An active manager can review a current offline release report and return a run for another rehearsal. Acceptance requires the latest two consecutive local runs to have passed. The manager explicitly confirms the decision against the displayed run. The `decideSandbox` request includes the current grant revision, diagnostic timestamp, run version, decision version and a fixed verdict of `accept` or `return`. The server rechecks offline readiness and the latest diagnostic and runs under the account lock. Repeated or stale decisions conflict. Corrections append a new decision, leaving prior entries intact.

The panel shows up to ten decisions for the current diagnostic. A newer run, a replaced diagnostic, expiry, revoked access or loss of the reviewer's manager role invalidates a previous decision. A new review can then be recorded against eligible evidence. Download requires a fresh passing offline review. The `weekly-local-acceptance.v1` export contains the confirmed verdict, timing, versions, gate booleans and the two most recent local run summaries where available. It omits reviewer and customer identities, request data and receipt references.

Local acceptance is a record of human review only. Vendor connectivity, vendor acceptance and production activation remain unverified and disabled.

### Offline CreativeMax MCP onboarding

After two successful local runs and an explicit manager acceptance, the connections panel offers an onboarding package. Download and verification each ask the existing private route to revalidate the manager, grant, current diagnostic, latest run, acceptance and offline release gates. `prepareOnboarding` accepts only the expected grant, run and review versions and the diagnostic time. The package identifier is a label for the decision. Possession does not grant access.

The browser builds `weekly-sandbox-onboarding.v1` with the decision binding, expiry, offline tool contract, four recommendation samples, reconnect sample and eight recovery cases. All examples are fixed. No credentials, customer content, internal identities or operational receipts are included. The JSON package size limit is 512 KiB. The browser compares the selected package with the current binding, checks expiry, verifies the fixed examples and runs the local contract, session and recovery validators. File contents are never posted. The downloadable `weekly-onboarding-result.v1` verdict contains only fixed fields and a result category.

Returning a decision, starting a new rehearsal, permission loss or diagnostic replacement invalidates the previous package. A successful local check does not enroll an account with CreativeMax. The vendor sandbox and live release remain disabled.

### Validate accepted sandbox samples

From **Connections**, run local validation after accepting two successful rehearsals. The manager request `validateSandbox` supplies the same expected versions and diagnostic time as `prepareOnboarding`, plus the latest validation version (initially zero). The server constructs the accepted packet independently. A file selected for browser comparison is never submitted to this operation.

The eight checks cover the canonical packet, changed decision binding, expiry, non-zero allowance, reconnect catalogue drift, reused receipts, missing recovery cases and independent completion of two interrupted jobs. The in-process adapter permits two submissions, four reads and six normal negotiations. The transaction checks the latest diagnostic, run and decision, current reviewer role, permission, expiry and counter. The five latest results for the current acceptance are available on reload. A newer run or decision invalidates them for the current view.

The exported `weekly-sandbox-validation.v1` contains a timestamp, version, local check results and fixed offline flags. It contains no customer identifier, packet identifier, endpoint, credential or job payload. A passing result grants no vendor permission. Vendor interoperability and any live release remain unverified and blocked.

### Comparing an offline sandbox export

After a passed validation, download the comparison sample from Connections. Use only synthetic data and the normalised offline JSON format. No credentials or provider address are required. The manager-only `prepareCompatibility` operation rechecks the current grant, run, diagnostic, decision and latest passed validation on each download or comparison. The request contains version metadata and diagnostic time only.

The browser verifies a file of at most 512 KiB against that binding and its expiry. It checks the pinned contract, all four actions, a session with at least three negotiated connections and all eight recovery cases. Valid request identifiers, receipt references and case order can differ from the sample. Each case needs a separate receipt, including across the three suites. A malformed envelope, additional settings, expiry, changed validation or mismatched response prevents a pass. No file contents leave the browser. The downloadable report contains fixed verdicts and counts only. A match describes local format compatibility and cannot establish a vendor connection or authorise live use.

### CreativeMax conformance checks

After a compatible offline file passes, the browser uses separate in-memory copies to test eight rejection paths. These cover a positive spending allowance, changed negotiation on reconnect, unexpected catalogue pagination, mismatched response ID, repeated submission, absent receipt, excessive sample size and missing budget hold. Each case must fail for its expected reason. A stale, malformed, oversized or incompatible input receives no conformance result. The downloadable `weekly-sandbox-conformance.v1` report carries fixed check names and booleans only alongside format, protocol and offline flags.

This is a test of the local validators. Live vendor behaviour, network transport and hosted authentication require separately authorised verification.

## Offline acceptance

The local acceptance round is Sprint 20. Use the [evidence and ownership checklist](weekly-review-release.md) to record operator feedback before adding further analytics.

- Walk the full connection, report, approval, action, outcome and revocation flow with representative English and zh-HK users using disposable data.
- Check keyboard navigation, mobile layouts, stale-state recovery and role changes. Review the trial, transfer and forecast thresholds with operators.
- Rehearse a clean install and upgrade with local PostgreSQL, including simultaneous connections, duplicate submissions and rollback by feature flag.
- Record outstanding defects, ownership, release criteria and a go or hold decision. Keep all providers off.

If a connected pilot is later requested, allow an estimated two or three more sprints after that acceptance round, conditional on the actual CreativeMax specification, approved sandbox access and explicit permission. Suggested stages are contract mapping, controlled interoperability testing and a monitored pilot with rollback rehearsal. These are planning estimates only.

## Local verification

Use Node 24.x and the locked dependencies. Set `CI=1` for the network guard. The [handover reference checks](../handovers/assistant-integration-v2/README.md) are independent of these application tests.

```sh
node node_modules/vitest/vitest.mjs run __tests__/weekly-review --maxWorkers=2
node node_modules/vitest/vitest.mjs run --config tests/weekly-review/vitest.config.ts --testTimeout=600000 --hookTimeout=180000
npm run typecheck
npm run lint
npm run audit:text
node node_modules/vitest/vitest.mjs run --exclude '__tests__/integration/**' --maxWorkers=6 --testTimeout=120000 --hookTimeout=120000
```

Install Playwright Chromium or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a local executable. The browser harness bundles the application panels and report body, routes browser requests to the real handlers, and executes captured post-response callbacks with test sessions and in-memory PostgreSQL. It writes screenshots to `artifacts/weekly-review-s30/`. The offline worksheet validates 27 aliases and a separate catalogue for two tools. Each locale checks two-session recovery, crossed results, trace replay and the v2 pilot hold. Each locale checks a mapped rehearsal, rejected catalogue change, redacted pilot hold, keyboard confirmation, stale permissions, evidence retry and rollback, ranking outcomes, individual recovery checkpoints, transfer advice, confirmed recalibration and saved results, local conformance, the decision reason after reload, action durability, per-strategy outcomes, drift across four closed windows, offline compatibility with unique and reused receipts, the paired trial results, portfolio action outcomes, schedule comparison, method accuracy, sandbox validation and download, the onboarding package and a changed example, ranking trial restoration, action completion and reload, owner alternatives, range confidence, the sandbox return and acceptance decisions, ranking history and reuse, recovery advice, owner outcomes, forecast reliability, the ranking preview and saved setting, forecast persistence, transfer completion, signal analysis, rehearsal history, the sandbox rehearsal, rank gains, grouped allocations, recovery comparisons, adaptive estimates, offline release readiness before and after diagnostics, follow-up ownership, confirmed transfers, forecast validation, ranked pairs, recovery acceptance, relapse watch and checkpoint persistence, booking utilisation, ranking sensitivity, repeated comparisons, claim capacity previews, reconnect drift, the readiness download, compact scheduling, batch confirmation and persistence, ranking confidence, recovery checkpoints, early warnings, first-claim trends, local contract and transcript comparison, four-scenario replay and receipt download, feedback persistence, capacity scenarios, workload transfer, UTC booking and rescheduling, escalation, health snapshots, recovery filters and batch results, response targets and work completion. Prior health observations, ranked starts, measurements and historical claims use synthetic fixtures. The browser harness includes a separate fixture step for illustrating historical comparisons. The separate disposable PostgreSQL test covers concurrent connections. Hosted sign-in, a deployed scheduler and vendor interoperability remain unverified.

## Rollback

Set `FEATURE_WEEKLY_REVIEW=0` to hide the panels and stop new review work. Clear the recovery allowlist and stop any separately configured invocations. Retain migrations and private records. Retain migration 146 on rollback. Sprint 18 can read adjusted points but cannot distinguish them from ordinary forecasts. Keep the weekly feature off until the new UI is restored. Grouped transfers remain ordinary assignment and schedule events. Saved checkpoints remain ordinary private health history on rollback. Revoke relevant grants first if old work must stay blocked after re-enabling. Leave the feature off for earlier application versions that assume one measurement per item.

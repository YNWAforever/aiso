import 'server-only'
import { versionLocks } from '@/lib/change-sets/store'
import type { db } from '@/lib/db'
import type { Witness } from './read-model'

type Sql = ReturnType<typeof db>

const ISO = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
const UUID_REGEX = '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'

export type NormalizedRecheckScope = {
  accountId: string
  actorId: string
  clientId: string
  itemId: string
  versionId: string
}

export type LoadedRecheckState = {
  member: boolean
  owned: boolean
  client_status: string | null
  version: Record<string, unknown> | null
  latest_id: string | null
  witness: Witness
  anchor_at: Date | string
  reserved_units: number
  target_header: Record<string, unknown> | null
  request_header: Record<string, unknown> | null
  receipt: unknown | null
}

export type RecheckWriteParams = {
  scope: NormalizedRecheckScope
  anchorIso: string | null
  contentHash: string
  liveCheckId: string
  requestId: string
  planFingerprint: string
  expectedWitness: Witness
  manifestJson: string
  planItemsJson: string
  planSubjectsJson: string
  expectedAnswers: number
  expectedSubjectCount: number
  budgetCap: number
}

export type RecheckWriteRow = {
  kind: 'created' | 'replayed' | 'denied' | 'not_found' | 'not_open' | 'conflict' | 'quota_exceeded'
  recheck_id: string | null
  run_id: string | null
  created_at_iso: string | null
  updated_at_iso: string | null
  receipt: unknown | null
  witness: unknown | null
  anchor_at: Date | string | null
}

type BaselineLockIds = {
  runIds: readonly string[]
  itemIds: readonly string[]
  attemptIds: readonly string[]
  observationIds: readonly string[]
}

function coreCtes(
  sql: Sql,
  scope: NormalizedRecheckScope,
  anchorIso: string | null,
  hashFilter: string | null = null,
  requestId: string | null = null,
) {
  const requestHeaderCte = requestId === null
    ? sql`request_header AS MATERIALIZED (
        SELECT NULL::uuid AS id, NULL::uuid AS request_id, NULL::uuid AS client_id,
          NULL::uuid AS work_item_id, NULL::uuid AS version_id, NULL::text AS content_hash,
          NULL::uuid AS run_id
        WHERE false
      )`
    : sql`request_header AS MATERIALIZED (
        SELECT h.id, h.request_id, h.client_id, h.work_item_id, h.version_id, h.content_hash, h.run_id
        FROM work_item_answer_rechecks h CROSS JOIN version v
        WHERE h.account_id = ${scope.accountId}::uuid AND h.request_id = ${requestId}::uuid
          AND EXISTS (SELECT 1 FROM member)
          AND v.content_hash = ${hashFilter}::text
      )`
  return sql`
    anchor AS MATERIALIZED (
      SELECT COALESCE(${anchorIso}::timestamptz, clock_timestamp()) AS at
    ),
    member AS MATERIALIZED (
      SELECT p.id FROM profiles p
      WHERE p.id = ${scope.actorId}::uuid AND p.account_id = ${scope.accountId}::uuid
        AND p.deactivated_at IS NULL
    ),
    scope AS MATERIALIZED (
      SELECT d.id AS work_item_id, d.account_id, d.client_id, c.status AS client_status
      FROM evidence_work_items d
      JOIN clients c ON c.id = d.client_id AND c.account_id = d.account_id
      JOIN accounts a ON a.id = d.account_id
      WHERE d.account_id = ${scope.accountId}::uuid AND d.client_id = ${scope.clientId}::uuid
        AND d.id = ${scope.itemId}::uuid AND d.source_kind IN ('pulse-metric', 'scan-check')
        AND EXISTS (SELECT 1 FROM member)
    ),
    version AS MATERIALIZED (
      SELECT v.* FROM work_item_versions v JOIN scope s
        ON v.account_id = s.account_id AND v.client_id = s.client_id AND v.work_item_id = s.work_item_id
      WHERE v.account_id = ${scope.accountId}::uuid AND v.client_id = ${scope.clientId}::uuid
        AND v.work_item_id = ${scope.itemId}::uuid AND v.id = ${scope.versionId}::uuid
        AND EXISTS (SELECT 1 FROM member)
    ),
    baseline_version AS MATERIALIZED (
      SELECT v.* FROM version v
      WHERE ${hashFilter}::text IS NULL OR v.content_hash = ${hashFilter}::text
    ),
    latest AS MATERIALIZED (
      SELECT v.id FROM work_item_versions v JOIN scope s
        ON v.account_id = s.account_id AND v.client_id = s.client_id AND v.work_item_id = s.work_item_id
      WHERE v.account_id = ${scope.accountId}::uuid AND v.client_id = ${scope.clientId}::uuid
        AND v.work_item_id = ${scope.itemId}::uuid
      ORDER BY v.version_number DESC LIMIT 1
    ),
    decision AS MATERIALIZED (
      SELECT d.* FROM work_item_decisions d JOIN version v
        ON d.account_id = v.account_id AND d.client_id = v.client_id AND d.work_item_id = v.work_item_id
        AND d.version_id = v.id AND d.content_hash = v.content_hash
    ),
    account AS MATERIALIZED (
      SELECT a.id, a.plan, a.status, a.stripe_subscription_id, a.override_plan,
        CASE
          WHEN a.trial_ends_at IS NULL THEN NULL
          WHEN isfinite(a.trial_ends_at) THEN to_char(a.trial_ends_at AT TIME ZONE 'UTC', ${ISO})
          ELSE 'infinity'
        END AS trial_ends_at,
        CASE
          WHEN a.override_expires_at IS NULL THEN NULL
          WHEN isfinite(a.override_expires_at) THEN to_char(a.override_expires_at AT TIME ZONE 'UTC', ${ISO})
          ELSE 'infinity'
        END AS override_expires_at,
        a.trial_ends_at AS trial_ends_at_raw,
        a.override_expires_at AS override_expires_at_raw
      FROM accounts a WHERE a.id = ${scope.accountId}::uuid AND EXISTS (SELECT 1 FROM member)
    ),
    entitlement_boundary AS MATERIALIZED (
      SELECT a.id,
        (
          a.override_plan IN ('free', 'basic', 'pro', 'enterprise', 'partner')
          AND (
            a.override_expires_at IS NULL
            OR (isfinite(a.override_expires_at_raw) AND a.override_expires_at_raw > clock.at)
          )
        ) AS override_live,
        (
          a.trial_ends_at_raw IS NOT NULL AND isfinite(a.trial_ends_at_raw)
          AND a.trial_ends_at_raw > clock.at
        ) AS trial_live,
        (a.stripe_subscription_id IS NOT NULL AND length(a.stripe_subscription_id) > 0) AS has_subscription
      FROM account a CROSS JOIN anchor clock
    ),
    evaluation_week AS MATERIALIZED (
      SELECT date_trunc('week', clock.at AT TIME ZONE 'UTC')::date AS start FROM anchor clock
    ),
    reserved AS MATERIALIZED (
      SELECT COALESCE((
        SELECT sum(h.reserved_units) FROM work_item_answer_rechecks h
        WHERE h.account_id = ${scope.accountId}::uuid AND h.scan_week = w.start
          AND EXISTS (SELECT 1 FROM member)
      ), 0)::int AS units
      FROM evaluation_week w
    ),
    active_deliveries AS MATERIALIZED (
      SELECT e.id, e.delivered_at, e.recorded_at, e.provenance
      FROM work_item_delivery_events e
      JOIN baseline_version v
        ON e.account_id = v.account_id AND e.client_id = v.client_id AND e.work_item_id = v.work_item_id
        AND e.version_id = v.id AND e.content_hash = v.content_hash
      CROSS JOIN anchor clock
      WHERE e.kind = 'attest' AND e.delivered_at <= clock.at AND e.recorded_at <= clock.at
        AND NOT EXISTS (
          SELECT 1 FROM work_item_delivery_events w
          WHERE w.account_id = e.account_id AND w.client_id = e.client_id AND w.work_item_id = e.work_item_id
            AND w.version_id = e.version_id AND w.content_hash = e.content_hash
            AND w.target_attestation_id = e.id AND w.kind = 'withdraw'
        )
    ),
    active_delivery AS MATERIALIZED (
      SELECT * FROM active_deliveries ORDER BY recorded_at DESC, id DESC LIMIT 1
    ),
    latest_check AS MATERIALIZED (
      SELECT c.id, c.outcome, c.checked_at, c.recorded_at
      FROM site_edit_live_checks c
      JOIN baseline_version v
        ON c.account_id = v.account_id AND c.client_id = v.client_id AND c.work_item_id = v.work_item_id
        AND c.version_id = v.id AND c.content_hash = v.content_hash
      CROSS JOIN anchor clock
      WHERE EXISTS (SELECT 1 FROM active_delivery a WHERE c.checked_at >= a.delivered_at)
        AND c.checked_at <= clock.at AND c.recorded_at <= clock.at
      ORDER BY c.checked_at DESC, c.recorded_at DESC, c.id DESC
      LIMIT 1
    ),
    snapshot_evidence AS MATERIALIZED (
      SELECT 1 AS position, v.content->'evidenceSnapshot'->'evidence' AS evidence
      FROM baseline_version v WHERE v.content->>'schemaVersion' = '1'
      UNION ALL
      SELECT elem.ordinality::int AS position, elem.value->'evidence' AS evidence
      FROM baseline_version v
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN v.content->>'schemaVersion' = '2' AND jsonb_typeof(v.content->'evidenceSnapshots') = 'array'
          THEN v.content->'evidenceSnapshots'
          ELSE '[]'::jsonb
        END
      ) WITH ORDINALITY AS elem(value, ordinality)
    ),
    observation_ids AS MATERIALIZED (
      SELECT DISTINCT lower(evidence->>'id') AS observation_id
      FROM snapshot_evidence
      WHERE jsonb_typeof(evidence) = 'object' AND evidence->>'kind' = 'pulse-metric'
        AND lower(evidence->>'id') ~* ${UUID_REGEX}
    ),
    frozen_baseline_targets AS MATERIALIZED (
      SELECT m.id AS observation_id, m.run_item_id AS item_id,
        i.accepted_attempt_id AS accepted_attempt_id, a.raw_answer AS accepted_raw_answer
      FROM pulse_metrics m
      JOIN clients cl ON cl.id = m.client_id AND cl.account_id = ${scope.accountId}::uuid
      JOIN observation_ids o ON o.observation_id = m.id::text
      LEFT JOIN pulse_run_items i
        ON i.id = m.run_item_id AND i.account_id = cl.account_id AND i.client_id = cl.id
      LEFT JOIN pulse_item_attempts a
        ON a.id = i.accepted_attempt_id AND a.item_id = i.id AND a.account_id = i.account_id AND a.client_id = i.client_id
      WHERE cl.id = ${scope.clientId}::uuid
        AND EXISTS (SELECT 1 FROM member) AND EXISTS (SELECT 1 FROM baseline_version)
    ),
    classification_history_applicable AS MATERIALIZED (
      SELECT
        'native'::text AS history_source,
        ca.id AS history_id,
        f.item_id,
        f.observation_id,
        ca.provider_attempt_id::text AS attempt_id_text,
        NULL::text AS answer_hash,
        ca.analysis,
        ca.analysis->>'method' AS method,
        ca.analysis->>'version' AS policy_version,
        NULL::jsonb AS context,
        ca.started_at AS created_at,
        ca.finished_at,
        0 AS source_priority,
        f.accepted_attempt_id,
        f.accepted_raw_answer
      FROM pulse_classification_attempts ca
      JOIN frozen_baseline_targets f ON f.item_id = ca.item_id
      CROSS JOIN baseline_version ver
      WHERE ca.account_id = ${scope.accountId}::uuid AND ca.client_id = ${scope.clientId}::uuid
        AND ca.status = 'classified' AND ca.finished_at IS NOT NULL
        AND ca.finished_at <= ver.submitted_at
      UNION ALL
      SELECT
        'legacy_identity_review'::text AS history_source,
        la.id AS history_id,
        f.item_id,
        f.observation_id,
        la.context->>'attemptId' AS attempt_id_text,
        la.answer_hash,
        la.analysis,
        la.analysis->>'method' AS method,
        la.analysis->>'version' AS policy_version,
        la.context,
        la.created_at,
        la.finished_at,
        1 AS source_priority,
        f.accepted_attempt_id,
        f.accepted_raw_answer
      FROM pulse_legacy_classification_attempts la
      JOIN pulse_metrics m ON m.id = la.observation_id AND m.client_id = la.client_id
      JOIN frozen_baseline_targets f
        ON f.observation_id = la.observation_id AND f.item_id = m.run_item_id
      CROSS JOIN baseline_version ver
      WHERE la.account_id = ${scope.accountId}::uuid AND la.client_id = ${scope.clientId}::uuid
        AND (
          la.status = 'classified'
          OR (la.status = 'fallback' AND la.analysis->>'diagnosticReason' = 'brand_identity_uncertain')
        )
        AND la.finished_at IS NOT NULL
        AND la.finished_at <= ver.submitted_at
        AND la.context->>'basis' = 'identity-review'
    ),
    classification_history_ranked AS MATERIALIZED (
      SELECT *, row_number() OVER (
        PARTITION BY item_id, observation_id
        ORDER BY finished_at DESC, created_at DESC, source_priority DESC, history_id DESC
      ) AS history_rank
      FROM classification_history_applicable
    ),
    classification_history_latest AS MATERIALIZED (
      SELECT *,
        CASE
          WHEN jsonb_typeof(analysis) = 'object'
            AND analysis->>'classificationStatus' = 'classified'
            AND jsonb_typeof(analysis->'brandMentioned') = 'boolean'
            AND jsonb_typeof(analysis->'identity') = 'object'
            AND NULLIF(btrim(analysis->>'method'), '') IS NOT NULL
            AND NULLIF(btrim(analysis->>'version'), '') IS NOT NULL
            AND (
              (
                history_source = 'native'
                AND accepted_attempt_id IS NOT NULL
                AND attempt_id_text = accepted_attempt_id::text
              )
              OR (
                history_source = 'legacy_identity_review'
                AND accepted_attempt_id IS NOT NULL
                AND NULLIF(btrim(attempt_id_text), '') IS NOT NULL
                AND lower(attempt_id_text) = accepted_attempt_id::text
                AND accepted_raw_answer IS NOT NULL
                AND answer_hash = encode(sha256(convert_to(accepted_raw_answer, 'UTF8')), 'hex')
                AND jsonb_typeof(context) = 'object'
                AND NULLIF(btrim(context->>'version'), '') IS NOT NULL
                AND context->>'version' = analysis->>'version'
                AND jsonb_typeof(context->'identity') = 'object'
                AND context->'identity' = analysis->'identity'
              )
            )
          THEN true
          ELSE false
        END AS history_valid
      FROM classification_history_ranked
      WHERE history_rank = 1
    ),
    baseline_facts AS MATERIALIZED (
      SELECT m.id AS observation_id, m.question, m.platform, m.prompt_id, m.scan_week,
        m.created_at AS recorded_at,
        CASE WHEN hist.history_valid THEN (hist.analysis->>'brandMentioned')::boolean ELSE NULL END AS brand_mentioned,
        m.collection_outcome,
        CASE WHEN hist.history_valid AND i.classification_status = 'classified'
          THEN m.classification_status ELSE NULL END AS classification_status,
        hist.history_id AS classification_history_id,
        hist.history_source AS classification_history_source,
        hist.finished_at AS classification_history_finished_at,
        COALESCE(
          conflict.matched_name,
          CASE
            WHEN hist.history_valid
              AND hist.analysis->>'method' = 'literal-absence'
              AND hist.analysis->>'brandMentioned' = 'false'
              AND a.raw_answer IS NOT NULL
            THEN public.pulse_visible_name(
              a.raw_answer,
              hist.analysis->'identity'->>'name',
              hist.analysis->'identity'->'aliases'
            )
          END
        ) AS conflict_matched_name,
        r.id AS run_id, r.purpose AS run_purpose,
        i.id AS item_id, i.status AS item_status, i.model_id AS item_model_id, i.platform AS item_platform,
        i.prompt_snapshot_id, i.snapshot AS item_snapshot,
        i.classification_status AS item_classification_status, i.attempt_count AS item_attempt_count,
        i.fence AS item_fence,
        a.id AS attempt_id, a.raw_answer AS attempt_raw_answer, a.actual_model AS attempt_actual_model,
        a.finished_at AS attempt_finished_at,
        CASE WHEN hist.history_valid THEN hist.method ELSE NULL END AS attempt_classification_method,
        CASE WHEN hist.history_valid THEN hist.analysis ELSE NULL END AS classification,
        r.manifest->'brand' AS manifest_brand,
        (
          a.id IS NOT NULL AND a.accepted IS TRUE AND a.collection_status = 'succeeded'
          AND a.attempt_number = i.attempt_count AND a.fence = i.fence
        ) AS accepted_attempt,
        a.collection_status AS attempt_collection_status, a.requested_model AS attempt_requested_model,
        a.collector AS attempt_collector, a.collector_version AS attempt_collector_version,
        CASE WHEN hist.history_valid THEN hist.policy_version ELSE NULL END AS attempt_classifier_version,
        a.grounding AS attempt_grounding,
        a.search_evidence AS attempt_search_evidence,
        a.attempt_number AS attempt_number, a.fence AS attempt_fence, a.lease_token AS attempt_lease_token
      FROM pulse_metrics m
      JOIN clients cl ON cl.id = m.client_id AND cl.account_id = ${scope.accountId}::uuid
      JOIN observation_ids o ON o.observation_id = m.id::text
      LEFT JOIN pulse_run_items i
        ON i.id = m.run_item_id AND i.account_id = cl.account_id AND i.client_id = cl.id
      LEFT JOIN pulse_runs r
        ON r.id = i.run_id AND r.account_id = i.account_id AND r.client_id = i.client_id
      LEFT JOIN pulse_item_attempts a
        ON a.id = i.accepted_attempt_id AND a.item_id = i.id AND a.account_id = i.account_id AND a.client_id = i.client_id
      LEFT JOIN classification_history_latest hist
        ON hist.item_id = i.id AND hist.observation_id = m.id
      LEFT JOIN pulse_mention_conflicts conflict
        ON conflict.id = m.id AND conflict.client_id = m.client_id AND conflict.account_id = cl.account_id
      WHERE cl.id = ${scope.clientId}::uuid
        AND EXISTS (SELECT 1 FROM member) AND EXISTS (SELECT 1 FROM baseline_version)
      ORDER BY m.id
    ),
    witness AS MATERIALIZED (
      SELECT jsonb_build_object(
        'format', 'answer-recheck.witness.v1',
        'scope', jsonb_build_object(
          'accountId', ${scope.accountId}::text,
          'actorId', ${scope.actorId}::text,
          'clientId', ${scope.clientId}::text,
          'itemId', ${scope.itemId}::text,
          'versionId', ${scope.versionId}::text
        ),
        'actorActive', EXISTS (SELECT 1 FROM member),
        'client', (SELECT jsonb_build_object('id', s.client_id, 'accountId', s.account_id, 'status', s.client_status) FROM scope s),
        'version', (
          SELECT jsonb_build_object(
            'id', v.id, 'accountId', v.account_id, 'clientId', v.client_id, 'workItemId', v.work_item_id,
            'versionNumber', v.version_number, 'draftRevision', v.draft_revision,
            'content', v.content, 'contentHash', v.content_hash,
            'submittedAt', to_char(v.submitted_at AT TIME ZONE 'UTC', ${ISO})
          ) FROM version v
        ),
        'latestVersionId', (SELECT id FROM latest),
        'decision', (
          SELECT jsonb_build_object(
            'id', d.id, 'decision', d.decision, 'versionId', d.version_id,
            'contentHash', d.content_hash, 'decidedAt', to_char(d.decided_at AT TIME ZONE 'UTC', ${ISO})
          ) FROM decision d
        ),
        'account', (
          SELECT jsonb_build_object(
            'id', a.id, 'plan', a.plan, 'status', a.status,
            'stripeSubscriptionId', a.stripe_subscription_id,
            'trialEndsAt', a.trial_ends_at, 'overridePlan', a.override_plan,
            'overrideExpiresAt', a.override_expires_at
          ) FROM account a
        ),
        'entitlementBoundary', (
          SELECT jsonb_build_object(
            'overrideLive', b.override_live, 'trialLive', b.trial_live,
            'hasSubscription', b.has_subscription
          ) FROM entitlement_boundary b
        ),
        'evaluationWeek', (SELECT to_char(w.start, 'YYYY-MM-DD') FROM evaluation_week w),
        'deliveryCount', (SELECT count(*)::int FROM active_deliveries),
        'delivery', (
          SELECT jsonb_build_object(
            'id', d.id,
            'deliveredAt', to_char(d.delivered_at AT TIME ZONE 'UTC', ${ISO}),
            'recordedAt', to_char(d.recorded_at AT TIME ZONE 'UTC', ${ISO}),
            'provenance', d.provenance
          ) FROM active_delivery d
        ),
        'latestCheck', (
          SELECT jsonb_build_object(
            'id', c.id, 'outcome', c.outcome,
            'checkedAt', to_char(c.checked_at AT TIME ZONE 'UTC', ${ISO}),
            'recordedAt', to_char(c.recorded_at AT TIME ZONE 'UTC', ${ISO})
          ) FROM latest_check c
        ),
        'baselineFacts', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'observationId', f.observation_id,
            'question', f.question,
            'platform', f.platform,
            'promptId', f.prompt_id,
            'scanWeek', to_char(f.scan_week, 'YYYY-MM-DD'),
            'recordedAt', to_char(f.recorded_at AT TIME ZONE 'UTC', ${ISO}),
            'brandMentioned', f.brand_mentioned,
            'collectionOutcome', f.collection_outcome,
            'classificationStatus', f.classification_status,
            'classificationHistoryId', f.classification_history_id,
            'classificationHistorySource', f.classification_history_source,
            'classificationHistoryFinishedAt', to_char(f.classification_history_finished_at AT TIME ZONE 'UTC', ${ISO}),
            'conflictMatchedName', f.conflict_matched_name,
            'runId', f.run_id,
            'runPurpose', f.run_purpose,
            'itemId', f.item_id,
            'itemStatus', f.item_status,
            'itemModelId', f.item_model_id,
            'itemPlatform', f.item_platform,
            'promptSnapshotId', f.prompt_snapshot_id,
            'itemSnapshot', f.item_snapshot,
            'itemClassificationStatus', f.item_classification_status,
            'itemAttemptCount', f.item_attempt_count,
            'itemFence', f.item_fence,
            'attemptId', f.attempt_id,
            'attemptRawAnswer', f.attempt_raw_answer,
            'attemptActualModel', f.attempt_actual_model,
            'attemptFinishedAt', to_char(f.attempt_finished_at AT TIME ZONE 'UTC', ${ISO}),
            'attemptClassificationMethod', f.attempt_classification_method,
            'classification', f.classification,
            'manifestBrand', f.manifest_brand,
            'acceptedAttempt', f.accepted_attempt,
            'attemptCollectionStatus', f.attempt_collection_status,
            'attemptRequestedModel', f.attempt_requested_model,
            'attemptCollector', f.attempt_collector,
            'attemptCollectorVersion', f.attempt_collector_version,
            'attemptClassifierVersion', f.attempt_classifier_version,
            'attemptGrounding', f.attempt_grounding,
            'attemptSearchEvidence', f.attempt_search_evidence,
            'attemptNumber', f.attempt_number,
            'attemptFence', f.attempt_fence,
            'attemptLeaseToken', f.attempt_lease_token
          ) ORDER BY f.observation_id) FROM baseline_facts f
        ), '[]'::jsonb)
      ) AS value
    ),
    target_header AS MATERIALIZED (
      SELECT h.* FROM work_item_answer_rechecks h JOIN version v
        ON h.account_id = v.account_id AND h.client_id = v.client_id
        AND h.work_item_id = v.work_item_id AND h.version_id = v.id AND h.content_hash = v.content_hash
      WHERE h.account_id = ${scope.accountId}::uuid AND h.client_id = ${scope.clientId}::uuid
        AND h.work_item_id = ${scope.itemId}::uuid AND h.version_id = ${scope.versionId}::uuid
        AND (${hashFilter}::text IS NULL OR v.content_hash = ${hashFilter}::text)
    ),
    ${requestHeaderCte},
    receipt_raw AS MATERIALIZED (
      SELECT * FROM target_header
    ),
    receipt_header AS MATERIALIZED (
      SELECT h.*, r.status AS run_status, r.updated_at AS run_updated_at,
        to_char(h.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at_iso,
        to_char(GREATEST(h.created_at, r.updated_at, COALESCE((SELECT max(i.updated_at) FROM pulse_run_items i WHERE i.run_id = h.run_id AND i.account_id = h.account_id AND i.client_id = h.client_id), h.created_at)) AT TIME ZONE 'UTC', ${ISO}) AS updated_at_iso,
        ch.checked_at AS live_checked_at_ts,
        to_char(ch.checked_at AT TIME ZONE 'UTC', ${ISO}) AS live_checked_at_iso,
        delivery.delivered_at AS delivery_at_ts,
        to_char(delivery.delivered_at AT TIME ZONE 'UTC', ${ISO}) AS delivery_at_iso
      FROM receipt_raw h
      JOIN pulse_runs r ON r.id = h.run_id AND r.account_id = h.account_id AND r.client_id = h.client_id AND r.purpose = 'recheck'
      LEFT JOIN site_edit_live_checks ch
        ON ch.id = h.live_check_id AND ch.account_id = h.account_id AND ch.version_id = h.version_id AND ch.content_hash = h.content_hash
      LEFT JOIN work_item_delivery_events delivery
        ON delivery.id = h.delivery_event_id AND delivery.kind = 'attest' AND delivery.account_id = h.account_id
        AND delivery.client_id = h.client_id AND delivery.work_item_id = h.work_item_id
        AND delivery.version_id = h.version_id AND delivery.content_hash = h.content_hash
    ),
    receipt_subject_rows AS MATERIALIZED (
      SELECT
        h.run_id AS header_run_id, h.account_id AS header_account_id, h.client_id AS header_client_id,
        s.ordinal, s.question, s.platform,
        s.baseline_observation_id, s.baseline_run_id, s.baseline_mentioned,
        to_char(s.baseline_recorded_at AT TIME ZONE 'UTC', ${ISO}) AS baseline_recorded_at_iso,
        to_char(s.baseline_scan_week, 'YYYY-MM-DD') AS baseline_week,
        s.baseline_snapshot, s.baseline_provenance,
        s.prompt_snapshot_id AS baseline_prompt_snapshot_id,
        s.model_id AS baseline_model_id, s.baseline_actual_model,
        s.baseline_identity, s.baseline_brand,
        frozen_history.analysis->'identity' AS frozen_baseline_identity,
        (frozen_history.history_valid IS NOT NULL) AS frozen_history_present,
        frozen_history.history_valid AS frozen_history_valid,
        s.scheduled, s.exclusion_reason, s.run_item_id,
        i.id AS item_id, i.run_id AS item_run_id, i.account_id AS item_account_id, i.client_id AS item_client_id,
        i.prompt_snapshot_id AS item_prompt_snapshot_id, i.snapshot AS item_snapshot,
        i.platform AS item_platform, i.model_id AS item_model_id, i.status AS item_status,
        i.attempt_count AS item_attempt_count, i.fence AS item_fence,
        i.accepted_attempt_id AS item_accepted_attempt_id,
        i.classification_status AS item_classification_status,
        i.classification_attempt_count AS item_classification_attempt_count,
        fa.id AS fa_id, fa.accepted AS fa_accepted, fa.collection_status AS fa_collection_status,
        fa.attempt_number AS fa_attempt_number, fa.fence AS fa_fence,
        (fa.raw_answer IS NOT NULL AND fa.raw_answer ~ '[^[:space:]]') AS fa_has_answer,
        fa.actual_model AS fa_actual_model, fa.requested_model AS fa_requested_model,
        to_char(fa.finished_at AT TIME ZONE 'UTC', ${ISO}) AS fa_finished_at_iso,
        CASE WHEN jsonb_typeof(fa.classification) = 'object' THEN fa.classification->>'classificationStatus' END AS fa_class_status,
        CASE WHEN jsonb_typeof(fa.classification->'brandMentioned') = 'boolean' THEN (fa.classification->>'brandMentioned')::boolean END AS fa_brand_mentioned,
        CASE WHEN jsonb_typeof(fa.classification) = 'object' THEN fa.classification->>'method' END AS fa_method,
        CASE WHEN jsonb_typeof(fa.classification) = 'object' THEN fa.classification->>'version' END AS fa_version,
        CASE WHEN jsonb_typeof(fa.classification->'identity') = 'object' THEN fa.classification->'identity' END AS fa_identity,
        fa.classifier_method AS fa_classifier_method,
        fa.classifier_version AS fa_classifier_version,
        fa.collector AS fa_collector, fa.collector_version AS fa_collector_version,
        fa.grounding AS fa_grounding, fa.search_evidence AS fa_search_evidence,
        (
          s.scheduled AND i.status = 'succeeded' AND fa.id IS NOT NULL AND fa.accepted IS TRUE
          AND fa.collection_status = 'succeeded' AND fa.attempt_number = i.attempt_count AND fa.fence = i.fence
          AND fa.raw_answer ~ '[^[:space:]]'
        ) AS evidence_readable,
        (
          s.scheduled AND i.status = 'succeeded' AND i.classification_status <> 'classified'
          AND i.classification_attempt_count >= 3
          AND (i.classification_lease_until IS NULL OR i.classification_lease_until <= anchor.at)
        ) AS classification_exhausted,
        (
          s.scheduled AND s.baseline_finished_at IS NOT NULL AND h.delivery_at_ts IS NOT NULL
          AND s.baseline_finished_at < h.delivery_at_ts
        ) AS baseline_before_delivery,
        (
          s.scheduled AND fa.finished_at IS NOT NULL AND h.live_checked_at_ts IS NOT NULL
          AND fa.finished_at >= h.live_checked_at_ts AND fa.finished_at <= anchor.at
        ) AS follow_up_after_confirmation,
        (
          s.scheduled AND i.status = 'succeeded' AND fa.id IS NOT NULL
          AND i.classification_status = 'classified' AND fa.classification->>'classificationStatus' = 'classified'
          AND jsonb_typeof(fa.classification->'brandMentioned') = 'boolean'
          AND (fa.classification->>'brandMentioned')::boolean = false
          AND fa.classifier_method = 'literal-absence' AND fa.classification->>'method' = 'literal-absence'
          AND jsonb_typeof(s.baseline_identity) = 'object'
          AND public.pulse_visible_name(fa.raw_answer, s.baseline_identity->>'name', s.baseline_identity->'aliases') IS NOT NULL
        ) AS visible_name_conflict
      FROM receipt_header h
      JOIN work_item_answer_recheck_subjects s
        ON s.recheck_id = h.id AND s.run_id = h.run_id AND s.client_id = h.client_id AND s.account_id = h.account_id
      LEFT JOIN pulse_run_items i
        ON i.id = s.run_item_id AND i.run_id = s.run_id AND i.client_id = s.client_id AND i.account_id = s.account_id
      LEFT JOIN pulse_item_attempts fa
        ON fa.id = i.accepted_attempt_id AND fa.item_id = i.id AND fa.account_id = i.account_id AND fa.client_id = i.client_id
      LEFT JOIN LATERAL (
        SELECT h.analysis, h.history_valid
        FROM classification_history_latest h
        WHERE h.item_id = s.baseline_run_item_id AND h.observation_id = s.baseline_observation_id
        LIMIT 1
      ) frozen_history ON true
      CROSS JOIN anchor
      ORDER BY s.ordinal
    ),
    receipt_result AS (
      SELECT jsonb_build_object(
        'header', jsonb_build_object(
          'id', h.id, 'runId', h.run_id, 'contentHash', h.content_hash,
          'createdAt', h.created_at_iso, 'updatedAt', h.updated_at_iso,
          'liveCheckId', h.live_check_id, 'liveCheckedAt', h.live_checked_at_iso,
          'deliveryEventId', h.delivery_event_id, 'deliveryAt', h.delivery_at_iso,
          'runStatus', h.run_status
        ),
        'subjects', COALESCE((
          SELECT jsonb_agg(to_jsonb(r) ORDER BY r.ordinal) FROM receipt_subject_rows r
        ), '[]'::jsonb)
      ) AS receipt
      FROM receipt_header h
    )
  `
}

export async function loadRecheckState(
  sql: Sql,
  scope: NormalizedRecheckScope,
  anchorIso: string | null,
  options: { contentHash?: string | null; requestId?: string | null } = {},
): Promise<LoadedRecheckState> {
  const rows = await sql`WITH ${coreCtes(sql, scope, anchorIso, options.contentHash ?? null, options.requestId ?? null)}
    SELECT EXISTS (SELECT 1 FROM member) AS member,
      EXISTS (SELECT 1 FROM scope) AS owned,
      (SELECT client_status FROM scope) AS client_status,
      (SELECT to_jsonb(v) || jsonb_build_object(
        'submitted_at', to_char(v.submitted_at AT TIME ZONE 'UTC', ${ISO}),
        'can_decide', false,
        'decision_record', (
          SELECT to_jsonb(d) || jsonb_build_object('decided_at', to_char(d.decided_at AT TIME ZONE 'UTC', ${ISO}))
          FROM decision d
        )
      ) FROM version v) AS version,
      (SELECT id FROM latest) AS latest_id,
      (SELECT value FROM witness) AS witness,
      (SELECT at FROM anchor) AS anchor_at,
      (SELECT units FROM reserved) AS reserved_units,
      (SELECT to_jsonb(h) FROM target_header h) AS target_header,
      (SELECT to_jsonb(h) FROM request_header h) AS request_header,
      (SELECT receipt FROM receipt_result) AS receipt`
  const row = (rows as unknown as LoadedRecheckState[])[0]
  if (!row) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  return row
}

export function lockRecheckSources(sql: Sql, scope: NormalizedRecheckScope, ids: BaselineLockIds) {
  const runIds = JSON.stringify(ids.runIds)
  const itemIds = JSON.stringify(ids.itemIds)
  const attemptIds = JSON.stringify(ids.attemptIds)
  const observationIds = JSON.stringify(ids.observationIds)
  return [
    sql`SELECT id FROM accounts WHERE id = ${scope.accountId}::uuid FOR UPDATE`,
    ...versionLocks(sql, scope.accountId, scope.clientId, scope.itemId, scope.actorId),
    sql`SELECT id FROM clients
      WHERE id = ${scope.clientId}::uuid AND account_id = ${scope.accountId}::uuid AND status = 'active'
      FOR SHARE`,
    sql`SELECT r.id FROM pulse_runs r
      WHERE r.account_id = ${scope.accountId}::uuid AND r.client_id = ${scope.clientId}::uuid
        AND r.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${runIds}::jsonb) AS x(value))
      ORDER BY r.id FOR SHARE`,
    sql`SELECT i.id FROM pulse_run_items i
      WHERE i.account_id = ${scope.accountId}::uuid AND i.client_id = ${scope.clientId}::uuid
        AND i.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${itemIds}::jsonb) AS x(value))
      ORDER BY i.id FOR SHARE`,
    sql`SELECT a.id FROM pulse_item_attempts a
      WHERE a.account_id = ${scope.accountId}::uuid AND a.client_id = ${scope.clientId}::uuid
        AND a.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${attemptIds}::jsonb) AS x(value))
      ORDER BY a.id FOR SHARE`,
    sql`SELECT m.id FROM pulse_metrics m
      JOIN clients c ON c.id = m.client_id AND c.account_id = ${scope.accountId}::uuid
      WHERE c.id = ${scope.clientId}::uuid
        AND m.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${observationIds}::jsonb) AS x(value))
      ORDER BY m.id FOR SHARE OF m`,
  ]
}

export function writeRecheckStatement(sql: Sql, params: RecheckWriteParams) {
  const { scope, anchorIso } = params
  const expectedWitness = JSON.stringify(params.expectedWitness)
  return sql`WITH ${coreCtes(sql, scope, anchorIso, params.contentHash, params.requestId)},
    gate AS MATERIALIZED (
      SELECT CASE
        WHEN NOT EXISTS (SELECT 1 FROM member) THEN 'denied'
        WHEN NOT EXISTS (SELECT 1 FROM scope) OR NOT EXISTS (SELECT 1 FROM version) THEN 'not_found'
        WHEN (SELECT content_hash FROM version) <> ${params.contentHash} THEN 'not_found'
        WHEN EXISTS (
          SELECT 1 FROM request_header h
          WHERE NOT (
            h.client_id = ${scope.clientId}::uuid AND h.work_item_id = ${scope.itemId}::uuid
            AND h.version_id = ${scope.versionId}::uuid AND h.content_hash = ${params.contentHash}
          )
        ) THEN 'conflict'
        WHEN EXISTS (SELECT 1 FROM target_header) THEN 'replayed'
        WHEN EXISTS (SELECT 1 FROM request_header) THEN 'conflict'
        WHEN NOT EXISTS (SELECT 1 FROM scope WHERE client_status = 'active') THEN 'not_found'
        WHEN (SELECT value FROM witness) <> ${expectedWitness}::jsonb THEN 'conflict'
        WHEN NOT EXISTS (SELECT 1 FROM latest WHERE id = ${scope.versionId}::uuid) THEN 'conflict'
        WHEN NOT EXISTS (SELECT 1 FROM decision WHERE decision = 'approved') THEN 'conflict'
        WHEN (SELECT count(*) FROM active_deliveries) <> 1 THEN 'conflict'
        WHEN NOT EXISTS (
          SELECT 1 FROM latest_check c CROSS JOIN version v
          WHERE c.id = ${params.liveCheckId}::uuid AND (
            (v.content->'editSpec'->>'kind' = 'jsonld_remove' AND c.outcome = 'missing')
            OR (v.content->'editSpec'->>'kind' IN ('jsonld', 'meta', 'llms_txt') AND c.outcome = 'found')
          )
        ) THEN 'conflict'
        WHEN (SELECT units FROM reserved) + ${params.expectedAnswers}::int > ${params.budgetCap}::int THEN 'quota_exceeded'
        ELSE 'created'
      END AS kind
    ),
    created_run AS (
      INSERT INTO pulse_runs (account_id, client_id, scan_week, manifest, purpose)
      SELECT ${scope.accountId}::uuid, ${scope.clientId}::uuid, w.start, ${params.manifestJson}::jsonb, 'recheck'
      FROM gate g CROSS JOIN evaluation_week w
      WHERE g.kind = 'created'
      RETURNING id, status, created_at, updated_at
    ),
    created_items AS (
      INSERT INTO pulse_run_items (run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id)
      SELECT cr.id, ${scope.accountId}::uuid, ${scope.clientId}::uuid,
        (item.value->>'promptSnapshotId')::uuid, item.value->'snapshot', item.value->>'platform', item.value->>'model'
      FROM created_run cr
      CROSS JOIN LATERAL jsonb_array_elements(${params.planItemsJson}::jsonb) AS item(value)
      RETURNING id, prompt_snapshot_id, model_id
    ),
    created_reservation AS (
      INSERT INTO pulse_run_reservations (run_id, account_id, client_id, scan_week, reserved_units)
      SELECT cr.id, ${scope.accountId}::uuid, ${scope.clientId}::uuid, w.start, ${params.expectedAnswers}::int
      FROM created_run cr CROSS JOIN evaluation_week w
      RETURNING run_id
    ),
    created_header AS (
      INSERT INTO work_item_answer_rechecks (
        account_id, client_id, work_item_id, version_id, content_hash, delivery_event_id,
        live_check_id, actor_id, run_id, request_id, plan_fingerprint, scan_week, reserved_units
      )
      SELECT ${scope.accountId}::uuid, ${scope.clientId}::uuid, ${scope.itemId}::uuid,
        ${scope.versionId}::uuid, ${params.contentHash}, ad.id, ${params.liveCheckId}::uuid,
        ${scope.actorId}::uuid, cr.id, ${params.requestId}::uuid, ${params.planFingerprint},
        w.start, ${params.expectedAnswers}::int
      FROM created_run cr
      CROSS JOIN active_delivery ad
      CROSS JOIN evaluation_week w
      CROSS JOIN gate g
      WHERE g.kind = 'created' AND (SELECT count(*) FROM active_deliveries) = 1
      RETURNING id, run_id, account_id, client_id, created_at
    ),
    created_subjects AS (
      INSERT INTO work_item_answer_recheck_subjects (
        recheck_id, run_id, account_id, client_id, ordinal, question, platform,
        baseline_observation_id, baseline_run_id, baseline_run_item_id, baseline_attempt_id,
        baseline_mentioned, baseline_recorded_at, baseline_scan_week, baseline_finished_at,
        baseline_snapshot, baseline_provenance, prompt_snapshot_id, model_id,
        baseline_actual_model, baseline_identity, baseline_brand, scheduled,
        exclusion_reason, run_item_id
      )
      SELECT ch.id, ch.run_id, ch.account_id, ch.client_id,
        (subject.value->>'ordinal')::smallint, subject.value->>'question', subject.value->>'platform',
        (subject.value->>'observationId')::uuid,
        NULLIF(subject.value->>'baselineRunId', '')::uuid,
        NULLIF(subject.value->>'baselineRunItemId', '')::uuid,
        NULLIF(subject.value->>'baselineAttemptId', '')::uuid,
        (subject.value->>'baselineMentioned')::boolean,
        NULLIF(subject.value->>'baselineRecordedAt', '')::timestamptz,
        NULLIF(subject.value->>'baselineWeek', '')::date,
        NULLIF(subject.value->>'baselineFinishedAt', '')::timestamptz,
        NULLIF(subject.value->'baselineSnapshot', 'null'::jsonb),
        NULLIF(subject.value->'baselineProvenance', 'null'::jsonb),
        NULLIF(subject.value->>'promptSnapshotId', '')::uuid,
        NULLIF(subject.value->>'modelId', ''),
        NULLIF(subject.value->>'baselineActualModel', ''),
        NULLIF(subject.value->'baselineIdentity', 'null'::jsonb),
        NULLIF(subject.value->'baselineBrand', 'null'::jsonb),
        (subject.value->>'scheduled')::boolean,
        NULLIF(subject.value->>'exclusionReason', ''),
        CASE WHEN (subject.value->>'scheduled')::boolean THEN item.id ELSE NULL END
      FROM created_header ch
      CROSS JOIN LATERAL jsonb_array_elements(${params.planSubjectsJson}::jsonb) AS subject(value)
      LEFT JOIN created_items item
        ON (subject.value->>'scheduled')::boolean
        AND item.prompt_snapshot_id = NULLIF(subject.value->>'promptSnapshotId', '')::uuid
        AND item.model_id = subject.value->>'modelId'
      RETURNING id, ordinal, scheduled, run_item_id
    ),
    insert_summary AS MATERIALIZED (
      SELECT
        (SELECT count(*)::int FROM created_run) AS runs,
        (SELECT count(*)::int FROM created_items) AS items,
        (SELECT count(*)::int FROM created_reservation) AS reservations,
        (SELECT count(*)::int FROM created_header) AS headers,
        (SELECT count(*)::int FROM created_subjects) AS subjects,
        (SELECT count(*)::int FROM created_subjects WHERE scheduled AND run_item_id IS NOT NULL) AS scheduled
    ),
    cardinality_guard AS MATERIALIZED (
      SELECT CASE
        WHEN (SELECT kind FROM gate) = 'created' THEN
          CASE
            WHEN runs = 1 AND items = ${params.expectedAnswers}::int AND reservations = 1
              AND headers = 1 AND subjects = ${params.expectedSubjectCount}::int
              AND scheduled = ${params.expectedAnswers}::int THEN 1
            ELSE 0
          END
        WHEN runs = 0 AND items = 0 AND reservations = 0 AND headers = 0 AND subjects = 0 THEN 1
        ELSE 0
      END AS ok
      FROM insert_summary
    )
    SELECT
      g.kind,
      ch.id AS recheck_id,
      ch.run_id AS run_id,
      to_char(ch.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at_iso,
      to_char(GREATEST(ch.created_at, cr.updated_at) AT TIME ZONE 'UTC', ${ISO}) AS updated_at_iso,
      (SELECT receipt FROM receipt_result) AS receipt,
      (SELECT value FROM witness) AS witness,
      (SELECT at FROM anchor) AS anchor_at,
      1 / (SELECT ok FROM cardinality_guard) AS cardinality_ok
    FROM gate g
    LEFT JOIN created_header ch ON g.kind = 'created'
    LEFT JOIN created_run cr ON g.kind = 'created'`
}

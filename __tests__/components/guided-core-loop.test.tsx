import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { ComponentPropsWithoutRef } from 'react'
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { href: string; prefetch?: boolean }) => {
    void prefetch
    return <a href={href} {...props}>{children}</a>
  },
}))
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { VersionWorkspace } from '@/components/change-sets/VersionWorkspace'
import { VisibilityView } from '@/components/pulse/VisibilityView'
import { ActionQueue } from '@/components/operating/ActionQueue'
import { LoopSummary } from '@/components/operating/LoopSummary'
import { WorkTimeline } from '@/components/operating/WorkTimeline'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import type { WorkSummary } from '@/lib/operating-loop/contracts'
import { draft, clientId, version, initial } from './c9d-fixtures'
import { monitorView } from '../../tests/fixtures/monitor'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const render = (node: React.ReactNode, lang: 'en' | 'zh-HK' = 'en') => renderToString(
  <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>,
)
const copy = (lang: 'en' | 'zh-HK') => (lang === 'en' ? en : zh).operatingLoop

function workspaceHome(overrides: Partial<WorkspaceHome> = {}): WorkspaceHome {
  return {
    client: { id: clientId, brand_name: 'Harbour Books', domain: 'harbour.example', industry: 'retail_ecommerce', status: 'active' },
    priorities: {
      state: 'ready',
      priorities: [{ checkKey: 'c2_llms_txt', bucket: 'core', assessment: 'fail', pointsAtStake: 8 }],
      primaryAction: { checkKey: 'c2_llms_txt', bucket: 'core', assessment: 'fail', pointsAtStake: 8 },
      needsEvidence: [], observedFindings: 1,
    },
    nextStep: { kind: 'review_results', labelKey: 'results', href: `/__locale__/dashboard/${clientId}/observations` },
    savedWork: {
      status: 'ok',
      data: [{
        id: draft.id, title: draft.title, checkKey: 'c2_llms_txt', status: 'changes_requested',
        versionNumber: 1, updatedAt: '2026-12-10T08:00:00.000Z',
      }],
    },
    siteHealth: {
      state: 'ready', observedAt: '2026-12-09T00:00:00.000Z', freshness: 'unknown',
      data: { scanId: 'scan-a', domain: 'harbour.example', score: 62, grade: 'C', displayState: 'scored', pillarScores: null },
    },
    history: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    visibility: {
      state: 'partial', observedAt: '2026-12-07T00:00:00.000Z', freshness: 'unknown', coverage: null,
      data: { scanWeek: '2026-12-07', brandMentions: 3, sovScore: 25, totalQueries: 12 } as NonNullable<WorkspaceHome['visibility']['data']>,
    },
    recommendations: { state: 'empty', data: null, observedAt: null, freshness: 'unknown', generated: true },
    ...overrides,
  }
}

const workItem: WorkSummary = {
  id: draft.id, title: draft.title, whyItMatters: 'why', stage: 'act', status: 'changes_requested',
  evidence: { state: 'measured', asOf: '2026-12-08T00:00:00.000Z' },
  primaryAction: { label: 'Read feedback', href: `/en/dashboard/${clientId}/actions/${draft.id}?view=review` },
  href: `/en/dashboard/${clientId}/actions/${draft.id}`, brandId: clientId, owner: null,
}
const suggested: WorkSummary = {
  ...workItem, id: 'suggestion:key', title: 'Add an FAQ answer', whyItMatters: 'why', status: 'suggested',
  evidence: { state: 'partial' }, primaryAction: { label: 'Save as draft', href: '#save-key' }, href: '#suggestion-key',
}

describe('guided core loop rendering', () => {
  it.each(['en', 'zh-HK'] as const)('renders the guided brand Home with one next move, loop and honest metrics in %s', lang => {
    const html = render(<GuidedBrandHome workspace={workspaceHome()} lang={lang} clientReportsOnline={false} />, lang)
    const c = copy(lang)
    const messages = lang === 'en' ? en : zh
    expect(html).toContain('Harbour Books')
    expect(html).toContain(c.loop.stages.monitor)
    expect(html).toContain(c.loop.stages.measure)
    expect(html).toContain(c.home.recentTitle)
    expect(html).toContain(c.home.metricsLabel)
    expect(html).toContain(c.loop.state.active)
    expect(html).toContain(messages.dashboard.operating.evidence.partial)
    expect(html).toContain(messages.dashboard.operating.evidence.measured)
    expect(html).toContain(`/${lang}/dashboard/${clientId}/actions/scans/scan-a`)
    expect(html).toContain(`/${lang}/dashboard/${clientId}/monitor`)
    expect(html).toContain(`/${lang}/dashboard/${clientId}/actions/${draft.id}?view=review`)
    expect(html).not.toContain(messages.today.askPlaceholder)
    expect(html.match(/data-testid="next-move-card"/g)).toHaveLength(1)
    expect(html.match(/data-testid="metric-strip"/g)).toHaveLength(1)
  })

  it.each(['en', 'zh-HK'] as const)('shows unavailable evidence and recent-change failure without inventing values in %s', lang => {
    const html = render(<GuidedBrandHome
      workspace={workspaceHome({
        savedWork: { status: 'error', error: 'failed' } as never,
        visibility: { state: 'error', data: null, observedAt: null, freshness: 'unknown', coverage: null },
        siteHealth: { state: 'error', data: null, observedAt: null, freshness: 'unknown' },
        priorities: { state: 'unavailable', priorities: [], primaryAction: null, needsEvidence: [], observedFindings: 0 },
      })}
      lang={lang}
      clientReportsOnline={false}
    />, lang)
    const c = copy(lang)
    const messages = lang === 'en' ? en : zh
    expect(html).toContain(c.home.recentUnavailable)
    expect(html).toContain(messages.dashboard.operating.evidence.unavailable)
  })

  it.each(['en', 'zh-HK'] as const)('renders the unified Work detail with six views and an honest timeline in %s', lang => {
    const html = render(<VersionWorkspace
      outcomeViewerKey="reviewer"
      clientId={clientId}
      workItemId={draft.id}
      initialDraft={draft}
      initial={initial}
      initialVersion={version}
      smeCopilot
      guided
      viewerProfileId="reviewer"
    />, lang)
    const c = copy(lang)
    const messages = lang === 'en' ? en : zh
    for (const view of ['overview', 'evidence', 'draft', 'review', 'delivery', 'outcome'] as const) {
      expect(html).toContain(c.work.views[view])
    }
    expect(html).toContain(`<h1 class="min-w-0 break-words text-2xl font-black tracking-tight text-foreground sm:text-3xl">${draft.title}</h1>`)
    expect(html).toContain(c.work.timelineTitle)
    expect(html).toContain(c.timeline.versionSubmitted.replace('{number}', '1'))
    expect(html).toContain(c.status.awaiting_review)
    expect(html).toContain(messages.changeSets.sme.chooseDecision)
    expect(html).toContain(c.work.backToActions)
    expect(html).toContain(`/${lang}/dashboard/${clientId}/actions/${draft.id}?view=review`)
    expect(html).not.toContain(messages.changeSets.backToDrafts)
  })

  it('explains submitter separation of duties instead of rendering a decision form', () => {
    const html = render(<VersionWorkspace
      outcomeViewerKey={version.submittedBy.profileId}
      clientId={clientId}
      workItemId={draft.id}
      initialDraft={draft}
      initial={{ ...initial, versions: [{ ...version, capabilities: { canDecide: false } }] }}
      initialVersion={{ ...version, capabilities: { canDecide: false } }}
      smeCopilot
      guided
      viewerProfileId={version.submittedBy.profileId}
    />)
    expect(html).toContain(en.operatingLoop.review.reason.submitter)
    expect(html).not.toContain(en.changeSets.recordDecision)
  })

  it('shows the recorded decision and reason on the review panel', () => {
    const decided = { ...version, capabilities: { canDecide: false }, decision: {
      decision: 'changes_requested' as const, reason: 'Add a source.',
      decidedAt: '2026-12-11T00:00:00Z',
      decidedBy: { profileId: '66666666-6666-4666-8666-666666666666', displayName: 'Reviewer', role: 'account_approver' as const },
    } }
    const html = render(<VersionWorkspace
      outcomeViewerKey="reviewer"
      clientId={clientId}
      workItemId={draft.id}
      initialDraft={draft}
      initial={{ versions: [decided], latestVersionId: decided.id, nextCursor: null }}
      initialVersion={decided}
      smeCopilot
      guided
      viewerProfileId="owner"
    />)
    expect(html).toContain(en.operatingLoop.timeline.changesRequested.replace('{number}', '1'))
    expect(html).toContain('Add a source.')
    expect(html).toContain(en.operatingLoop.status.changes_requested)
  })

  it.each(['en', 'zh-HK'] as const)('renders the guided Monitor evidence view with canonical links in %s', lang => {
    const html = render(<VisibilityView view={monitorView('2026-12-07')} lang={lang} now={new Date('2026-12-08T00:00:00Z')} guided />, lang)
    const messages = lang === 'en' ? en : zh
    expect(html).toContain(messages.pulseView.visibility.mentionRate)
    expect(html).toContain(`data-evidence-state="partial"`)
    expect(html).toContain(`/${lang}/dashboard/client-a/monitor/answers`)
  })

  it.each(['en', 'zh-HK'] as const)('groups ActionQueue rows by work state without duplicate primary actions in %s', lang => {
    const drafting: WorkSummary = {
      ...workItem, id: '77777777-7777-4777-8777-777777777777', status: 'drafting', stage: 'act',
      primaryAction: { label: 'Continue draft', href: `/en/dashboard/${clientId}/actions/77777777-7777-4777-8777-777777777777?view=draft` },
      href: `/en/dashboard/${clientId}/actions/77777777-7777-4777-8777-777777777777`,
    }
    const html = render(<ActionQueue items={[suggested, workItem, drafting]} view="queue" emptyTitle="empty" emptyBody="body" />, lang)
    const c = copy(lang)
    expect(html).toContain(c.groups.attention)
    expect(html).toContain(c.groups.progress)
    expect(html).toContain(c.status.suggested)
    expect(html).toContain(c.status.changes_requested)
    expect(html).toContain(`/en/dashboard/${clientId}/actions/${draft.id}`)
    expect(html.match(/data-testid="work-card"/g)).toHaveLength(3)
  })

  it('renders LoopSummary on mobile-collapsed and desktop structures and WorkTimeline states', () => {
    const stages = (['monitor', 'decide', 'act', 'deliver', 'measure'] as const).map((key, index) => ({
      key, href: `/en/${key}`, state: index === 0 ? 'active' as const : 'idle' as const, statusLabel: `label-${key}`,
    }))
    const loop = render(<LoopSummary activeStage="monitor" stages={stages} />)
    expect(loop).toContain('label-monitor')
    expect(loop).toContain(en.operatingLoop.loop.allStages)
    const timeline = render(<WorkTimeline currentStage="act" events={[{
      id: 'e1', at: '2026-12-10T00:00:00Z', stage: 'act', kind: 'draft_saved', title: 'Draft saved',
    }]} state="ready" />)
    expect(timeline).toContain('Draft saved')
    expect(timeline).toContain(en.operatingLoop.loop.stages.act)
    expect(render(<WorkTimeline currentStage="act" events={[]} state="empty" />)).toContain(en.operatingLoop.timeline.empty)
  })

  it('keeps the legacy workspace unchanged when guided is off', () => {
    const html = render(<VersionWorkspace
      outcomeViewerKey="reviewer"
      clientId={clientId}
      workItemId={draft.id}
      initialDraft={draft}
      initial={initial}
      initialVersion={version}
      smeCopilot
    />)
    expect(html).toContain(en.changeSets.backToDrafts)
    expect(html).not.toContain(en.operatingLoop.work.views.overview)
    expect(html).not.toContain(en.operatingLoop.work.timelineTitle)
  })
})

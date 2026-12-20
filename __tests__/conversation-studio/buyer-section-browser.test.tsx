import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToString } from 'react-dom/server'
import { PGlite } from '@electric-sql/pglite'
import { createTranslator } from 'next-intl'
import type { Browser, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { AssistantImprovementsScreen as StudioPage } from '@/components/conversation-studio/AssistantImprovementsScreen'
import { changeImprovement } from '@/lib/conversation-studio/improvement-actions'
import { readImprovement } from '@/lib/conversation-studio/page-improvements'
import { loadImprovementHome } from '@/lib/conversation-studio/improvement-starts'
import { StudioImprovementStart } from '@/components/dashboard/StudioImprovementStart'
import { encodePage, OwnerPage } from './fixtures/buyer-section-page'

const state = vi.hoisted(() => ({ pg: null as PGlite | null, fetch: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/security/public-url', () => ({
  createPublicUrlFetcher: () => state.fetch,
}))
vi.mock('@/lib/db', () => ({
  db:
    () =>
    async (parts: TemplateStringsArray, ...params: unknown[]) =>
      (
        await state.pg!.query(
          parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, ''),
          params,
        )
      ).rows,
}))
vi.mock('@/lib/auth', () => ({
  requireAuth: async () => ({
    id: actor,
    account_id: accountId,
    accounts: { override_plan: 'pro' },
  }),
}))
vi.mock('@/lib/work-items/service', async (original) => ({
  ...(await original<object>()),
  listAuthenticatedDrafts: async () => ({ items: [], nextCursor: null }),
}))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new TestRedirect(path)
  },
  notFound: () => {
    throw new Error('Unknown fixture page')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) =>
    createTranslator({
      locale,
      messages: locale === 'en' ? en : zh,
      namespace: 'studioImprovements',
    }),
}))

class TestRedirect extends Error {}
const accountId = randomUUID(),
  actor = randomUUID()
const origin = 'https://studio.fixture',
  target = 'https://dogalicious.example/',
  source = target + 'offer-b'
const site = (
  insert = '',
  label = '詳情',
) => `<title>Dogalicious</title><nav><a href="/offer-a">Trial A</a><a href="/offer-b">Trial B</a></nav>
  <main><h1>Dogalicious</h1><section id="start"><h2>Start your trial</h2><p>Choose a pack.</p>${insert}<a class="trial" data-offer="first" href="/offer-b"><span>${label.replaceAll('&', '&amp;')}</span></a></section></main>`
const publishedOffer =
  '<main><h1>Trial pack</h1><p>The first trial pack is free, one per household.</p><p>Delivery costs HK$40.</p></main>'
const cases = (['en', 'zh-HK'] as const).flatMap((locale) =>
  (['desktop', 'mobile'] as const).map((device) => ({ locale, device })),
)

async function waitForHydration(page: Page, previous?: string | null) {
  await page
    .locator(`html[data-hydrated="true"]${previous ? `:not([data-render="${previous}"])` : ''}`)
    .waitFor()
}
async function submit(page: Page, button: Locator) {
  const previous = await page.locator('html').getAttribute('data-render')
  const [reply] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${origin}/fixture-action`),
    button.click(),
  ])
  if (!reply.ok())
    throw new Error(`Owner action ${reply.request().postData()} returned ${await reply.text()}`)
  await waitForHydration(page, previous)
}

describe.skipIf(process.env.STUDIO_BROWSER_CHECK !== '1')(
  'hydrated buyer-section journey in Chromium',
  () => {
    let browser: Browser, js: string, css: string
    beforeAll(async () => {
      vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
      vi.stubEnv('FEATURE_SEARCH_CONSOLE', '1')
      vi.stubEnv('FEATURE_OUTCOME_INTEGRATIONS', '1')
      const { build } = await import('vite')
      const result = await build({
        configFile: false,
        envDir: false,
        // The fixture serves real page navigations and has no Next.js client router.
        plugins: [
          {
            name: 'fixture-navigation',
            enforce: 'pre',
            resolveId(id) {
              return id === 'next/link' ? '\0fixture-link' : null
            },
            load(id) {
              return id === '\0fixture-link' ? "export default 'a'" : null
            },
          },
        ],
        logLevel: 'error',
        oxc: { jsx: { development: false } },
        resolve: { alias: { '@': resolve('.') } },
        define: { 'process.env': JSON.stringify({ NODE_ENV: 'production' }) },
        build: {
          write: false,
          lib: {
            entry: resolve('__tests__/conversation-studio/fixtures/buyer-section-entry.tsx'),
            name: 'BuyerSectionFixture',
            formats: ['iife'],
          },
        },
      })
      const buildResult = Array.isArray(result) ? result[0] : result
      if (!('output' in buildResult)) throw new Error('Vite returned a watcher instead of a fixture bundle')
      const assets = buildResult.output
      const chunk = assets.find((asset) => asset.type === 'chunk'),
        sheet = assets.find((asset) => asset.type === 'asset' && asset.fileName.endsWith('.css'))
      if (!chunk || chunk.type !== 'chunk' || sheet?.type !== 'asset')
        throw new Error('Missing browser fixture bundle or stylesheet')
      js = chunk.code
      css = sheet.source.toString()
      const { chromium } = await import('playwright')
      browser = await chromium.launch({
        executablePath: chromium.executablePath(),
      })
      const pg = (state.pg = await PGlite.create())
      await pg.exec(`create role aeo_app; create table clients(id uuid, account_id uuid, brand_name text,domain text,status text,unique(id,account_id));
      create table prompt_bank(client_id uuid,question text,is_active boolean);
      create table pulse_runs(id uuid,client_id uuid,account_id uuid,purpose text);
      create table pulse_run_items(id uuid,run_id uuid,client_id uuid,account_id uuid,snapshot jsonb,platform text,accepted_attempt_id uuid);
      create table pulse_item_attempts(id uuid,item_id uuid,client_id uuid,account_id uuid,grounding text,actual_model text,requested_model text,raw_answer text,accepted boolean,collection_status text,search_evidence jsonb,finished_at timestamptz,provider_citations jsonb);
      create table pulse_metrics(id uuid,run_item_id uuid,client_id uuid,question text,scan_week date,brand_mentioned boolean,classification_status text,platform text,raw_answer text,created_at timestamptz,prompt_snapshot jsonb,requested_model text,actual_model text,grounding text,search_evidence jsonb,collected_at timestamptz);
      create table google_connections(id uuid,account_id uuid,status text);
      create table search_console_bindings(account_id uuid,client_id uuid,connection_id uuid,site_url text,permission_level text,bound_domain text,backfill_pending boolean,bound_at timestamptz);
      create table search_console_daily(account_id uuid,client_id uuid,scope text,page_url text,date date,synced_at timestamptz,clicks integer,impressions integer);
      create table search_console_page_queries(account_id uuid,client_id uuid,page_url text,date date,synced_at timestamptz,query text,clicks integer,impressions integer);
      create table outcome_events(account_id uuid,client_id uuid,kind text,page_url text,occurred_at timestamptz,sessions integer,conversions integer);`)
      await pg.exec(`create table client_entities(client_id uuid,account_id uuid,display_name text,aliases jsonb);
        alter table pulse_metrics add classifier_method text, add brand_snapshot jsonb;
        alter table pulse_runs add manifest jsonb;
        alter table pulse_item_attempts add classification jsonb, add classifier_method text;`)
      for (const name of [
        '115_studio_page_improvements',
        '116_studio_buyer_sections',
        '117_studio_offer_reviews',
        '118_studio_goal_results',
        '119_pulse_mention_conflicts',
      ])
        await pg.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
    }, 60000)
    afterAll(async () => {
      await browser?.close()
      await state.pg?.close()
      vi.unstubAllEnvs()
    })

    it.each(cases)(
      'selects, edits, approves, copies and verifies a section in $locale on $device',
      async ({ locale, device }) => {
        const { devices } = await import('playwright')
        const mobile = device === 'mobile'
        const options = mobile ? devices['Pixel 5'] : { viewport: { width: 1280, height: 840 } }
        const context = await browser.newContext({
          ...options,
          locale,
          permissions: ['clipboard-read', 'clipboard-write'],
        })
        const clientId = randomUUID(),
          base = `/${locale}/dashboard/${clientId}/assistant/improvements`
        const copy = (locale === 'en' ? en : zh).studioImprovements
        const query = locale === 'en' ? 'Dogalicious trial pack delivery fee' : 'Dogalicious 試食套餐運費'
        const question =
          locale === 'en'
            ? 'How much is delivery for the first trial pack?'
            : '第一次訂購試食套餐，運費是多少？'
        const home = base.slice(0, -'/improvements'.length)
        const tr = createTranslator({
          locale,
          messages: { studioImprovements: copy },
          namespace: 'studioImprovements',
        })
        const approved =
          locale === 'en'
            ? 'The first trial pack is free, one per household. Delivery is HK$40.'
            : '每戶首包試食免費，運費 HK$40。'
        const label = locale === 'en' ? 'See trial packs & details' : '查看試食套餐及詳情'
        let landing = site()
        let offerHtml = publishedOffer
        state.fetch.mockImplementation(async (url: string) => {
          if (url !== target && url !== source) throw new Error(`Unexpected fixture site read ${url}`)
          return new Response(url === source ? offerHtml : landing, {
            headers: { 'content-type': 'text/html' },
          })
        })
        try {
          await state.pg!.query(
            "insert into clients values ($1,$2,'Dogalicious','dogalicious.example','active')",
            [clientId, accountId],
          )
          const connection = randomUUID(),
            scope = { accountId, clientId }
          await state.pg!.query("insert into google_connections values($1,$2,'active')", [
            connection,
            accountId,
          ])
          await state.pg!.query(
            `insert into search_console_bindings values($1,$2,$3,'sc-domain:dogalicious.example','siteOwner','dogalicious.example',false,now()-interval '35 days')`,
            [accountId, clientId, connection],
          )
          await state.pg!.query(
            `insert into search_console_page_queries values($1,$2,$3,(now() at time zone 'UTC')::date-1,now(),$4,12,180)`,
            [accountId, clientId, target, query],
          )
          const page = await context.newPage(),
            errors: string[] = []
          page.on('pageerror', (err) => errors.push(err.message))
          page.setDefaultTimeout(8000)
          await page.route('**/*', async (route) => {
            const request = route.request(),
              url = new URL(request.url())
            if (url.origin !== origin) return route.abort()
            if (url.pathname === '/fixture.js')
              return route.fulfill({
                contentType: 'application/javascript',
                body: js,
              })
            if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css })
            if (url.pathname === '/fixture-action' && request.method() === 'POST') {
              const { previous, fields } = request.postDataJSON() as {
                previous: string
                fields: [string, string][]
              }
              const form = new FormData()
              for (const [key, value] of fields) form.append(key, value)
              try {
                return await route.fulfill({
                  status: 422,
                  json: {
                    error: await changeImprovement(locale, clientId, previous, form),
                  },
                })
              } catch (err) {
                if (!(err instanceof TestRedirect)) throw err
                return route.fulfill({ json: { redirect: err.message } })
              }
            }
            if (![base, home].includes(url.pathname) || request.method() !== 'GET')
              return route.fulfill({ status: 404 })
            const tree =
              url.pathname === home ? (
                <StudioImprovementStart
                  home={await loadImprovementHome(scope, 'dogalicious.example', true)}
                  lang={locale}
                  clientId={clientId}
                />
              ) : (
                await StudioPage({
                  params: Promise.resolve({ lang: locale, clientId }),
                  searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
                })
              )
            const data = {
              tree: encodePage(tree),
              locale,
              messages: { studioImprovements: copy },
            }
            const html = renderToString(
              <OwnerPage data={data} submit={changeImprovement.bind(null, locale, clientId)} />,
            )
            const payload = JSON.stringify(data).replace(/</g, '\\u003c')
            return route.fulfill({
              contentType: 'text/html; charset=utf-8',
              body: `<!doctype html><html lang="${locale}" data-render="${randomUUID()}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="aiso-studio">${html}</div><script type="application/json" id="page-data">${payload}</script><script>globalThis.process={env:{NODE_ENV:"production"}}</script><script src="/fixture.js"></script></body></html>`,
            })
          })
          await page.goto(origin + home)
          await waitForHydration(page).catch((error) => {
            throw new Error(`${error.message}\n${errors.join('\n')}`)
          })
          expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(options.viewport.width)
          await page.getByText(query, { exact: true }).waitFor()
          await page.getByRole('link', { name: copy.start.choose }).click()
          await waitForHydration(page)
          const buyerQuestion = page.getByLabel(copy.question, { exact: true })
          expect(await buyerQuestion.inputValue()).toBe(query)
          const goal = page.locator('select[name="goal"]')
          expect(await goal.inputValue()).toBe('enquiries')
          await buyerQuestion.fill('')
          expect(await buyerQuestion.getAttribute('placeholder')).toBe(query)
          await goal.selectOption('trials')
          expect(await page.getByLabel(copy.target, { exact: true }).inputValue()).toBe(target)
          await buyerQuestion.fill(question)
          await submit(page, page.getByRole('button', { name: copy.inspect, exact: true }))
          await page.getByRole('heading', { name: copy.section.chooseOffer }).waitFor()
          const choice = page.locator('form').filter({
            has: page.getByRole('link', { name: source, exact: true }),
          })
          await submit(page, choice.getByRole('button'))
          const answer = page.getByLabel(copy.section.answer),
            link = page.getByLabel(copy.section.linkText)
          expect(await answer.inputValue()).toBe(
            locale === 'en'
              ? 'The first trial pack is free, one per household. Delivery costs HK$40.'
              : '每戶首份試食套餐免費，運費 HK$40。',
          )
          await answer.fill(approved)
          await link.fill(label)
          const preview = page.getByLabel(copy.section.preview, {
            exact: true,
          })
          await preview.getByText(approved, { exact: true }).waitFor()
          expect(await preview.getByRole('link', { name: label }).getAttribute('href')).toBe(source)
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
          await submit(page, page.getByRole('button', { name: copy.section.save, exact: true }))
          await page.reload()
          await waitForHydration(page)
          expect(await answer.inputValue()).toBe(approved)
          expect(await link.inputValue()).toBe(label)
          await page.getByText(copy.section.saved, { exact: true }).waitFor()
          await submit(
            page,
            page.getByRole('button', {
              name: copy.section.approve,
              exact: true,
            }),
          )
          await page.getByRole('heading', { name: copy.section.approved, exact: true }).waitFor()
          expect(await page.locator('pre').innerText()).toContain(approved)
          await page.getByRole('button', { name: copy.section.html, exact: true }).click()
          const markup = await page.locator('pre').innerText()
          expect(markup).toBe(`<p>${approved}</p>`)
          await page.getByRole('button', { name: copy.copy, exact: true }).click()
          await page.getByText(copy.copied, { exact: true }).waitFor()
          const clipboard = await page.evaluate(() => navigator.clipboard.readText())
          expect(clipboard.replaceAll('\r\n', '\n')).toBe(markup)
          const verify = page.getByRole('button', {
              name: copy.verify,
              exact: true,
            }),
            id = new URL(page.url()).searchParams.get('id')!
          expect((await readImprovement(scope, id))?.inspection.origin).toMatchObject({
            kind: 'search',
            question: query,
            page: target,
            clicks: 12,
            impressions: 180,
          })
          landing = site(`<p>${approved}</p><a href="/offer-b">${label.replaceAll('&', '&amp;')}</a>`)
          await submit(page, verify)
          await page.getByText(copy.linkEdit.conflict, { exact: false }).first().waitFor()
          expect((await readImprovement(scope, id))?.first_verified_at).toBeNull()
          landing = site(clipboard, label)
          await submit(page, verify)
          await page.getByRole('status').filter({ hasText: copy.section.checks.found }).waitFor()
          await page.getByRole('heading', { name: copy.results, exact: true }).waitFor()
          expect((await readImprovement({ accountId, clientId }, id))?.first_verified_at).toBeTruthy()
          await page.getByRole('link', { name: copy.back, exact: true }).click()
          await waitForHydration(page)
          const savedItem = page.getByRole('listitem').filter({
            has: page.getByRole('link', { name: question, exact: true }),
          })
          expect(await savedItem.innerText()).toContain(copy.status.found)
          await savedItem.getByRole('link', { name: question, exact: true }).click()
          await waitForHydration(page)
          await page.getByRole('heading', { name: copy.results, exact: true }).waitFor()
          await page.getByRole('status').filter({ hasText: copy.section.checks.found }).waitFor()
          expect(await page.locator('pre').innerText()).toContain(approved)
          const pg = state.pg!
          await pg.query(
            `update studio_page_improvements set created_at=now()-interval '21 days',approved_at=now()-interval '20 days',
            first_verified_at=now()-interval '18 days',checked_at=now()-interval '18 days' where id=$1`,
            [id],
          )
          await pg.query(
            `insert into search_console_page_queries
             select account_id,client_id,$2,(first_verified_at at time zone 'America/Los_Angeles')::date+d,now(),$3,
               case when d<0 then 0 else 3 end,8 from studio_page_improvements cross join (values (-1),(1)) dates(d) where id=$1`,
            [id, target, query],
          )
          await pg.query(
            `insert into outcome_events(account_id,client_id,kind,page_url,occurred_at,sessions,conversions,goal_conversions)
            select account_id,client_id,'analytics',$2,first_verified_at + d * interval '24 hours',10,1,jsonb_build_object('trials',case when d between -3 and -1 or d between 1 and 7 then 1 else 0 end)
            from studio_page_improvements cross join generate_series(-14,14) d where id=$1 and d<>0`,
            [id, target],
          )
          await page.goto(origin + home)
          await waitForHydration(page)
          await page.getByRole('heading', { name: copy.start.results }).waitFor()
          await page.getByRole('link', { name: copy.start.open }).click()
          await waitForHydration(page)
          await page.getByText(tr('goalResults.more.trials', { count: 4 }), { exact: true }).waitFor()
          const searchTable = page.getByRole('table', { name: copy.queryResults.title })
          const queryRows = searchTable.locator('tbody').filter({ hasText: tr('queryResults.original', { query }) })
          await queryRows.getByRole('rowheader', { name: copy.clicks }).waitFor()
          expect(await queryRows.getByRole('row').filter({ hasText: copy.clicks }).getByRole('cell').allTextContents()).toEqual(['0', '3'])
          expect(await queryRows.getByRole('row').filter({ hasText: copy.queryResults.days }).getByRole('cell').allTextContents()).toEqual(['1', '1'])
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
          await submit(page, page.getByRole('button', { name: copy.goalResults.review, exact: true }))
          expect(new URL(page.url()).hash).toBe('#start')
          await page.getByRole('link', { name: question, exact: true }).click()
          await waitForHydration(page)
          expect((await readImprovement(scope, id))?.results_reviewed_at).toBeTruthy()
          const firstVerification = (await readImprovement({ accountId, clientId }, id))!.first_verified_at
          offerHtml = publishedOffer.replace('HK$40', 'HK$60')
          await submit(page, verify)
          await page.getByText(copy.offerReview.states.changed, { exact: true }).waitFor()
          await page.getByText('Delivery costs HK$60.', { exact: true }).first().waitFor()
          expect(await page.getByRole('button', { name: copy.copy, exact: true }).count()).toBe(0)
          await submit(
            page,
            page.getByRole('button', {
              name: copy.offerReview.prepare,
              exact: true,
            }),
          )
          const child = new URL(page.url()).searchParams.get('id')!
          expect(child).not.toBe(id)
          expect(
            await page.getByRole('link', { name: copy.offerReview.previousApproval }).getAttribute('href'),
          ).toContain(id)
          const revised = await answer.inputValue()
          expect(revised).toContain('HK$60')
          await submit(
            page,
            page.getByRole('button', {
              name: copy.section.approve,
              exact: true,
            }),
          )
          await page.getByRole('button', { name: copy.section.html, exact: true }).click()
          await page.getByRole('button', { name: copy.copy, exact: true }).click()
          await page.getByText(copy.copied, { exact: true }).waitFor()
          const updatedHtml = await page.evaluate(() => navigator.clipboard.readText())
          expect(updatedHtml).toBe(`<p>${revised}</p>`)
          landing = site(clipboard + updatedHtml, label)
          await submit(page, verify)
          await page.getByText(copy.section.checks.oldAnswerPresent, { exact: false }).first().waitFor()
          expect((await readImprovement({ accountId, clientId }, child))?.first_verified_at).toBeNull()
          landing = site(clipboard.replace(`<p>${approved}</p>`, updatedHtml), label)
          await submit(page, verify)
          expect((await readImprovement({ accountId, clientId }, child))?.first_verified_at).toBeTruthy()
          expect((await readImprovement({ accountId, clientId }, id))?.first_verified_at).toEqual(
            firstVerification,
          )
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
          await page.getByRole('link', { name: copy.back, exact: true }).click()
          await waitForHydration(page)
          const entries = page
            .getByRole('listitem')
            .filter({ has: page.getByRole('link', { name: question, exact: true }) })
          expect(await entries.first().getByRole('link').getAttribute('href')).toContain(child)
          expect(await entries.last().innerText()).toContain(copy.offerReview.superseded)
          expect(await entries.last().innerText()).not.toContain(copy.offerReview.states.changed)
          expect(errors).toEqual([])
        } finally {
          await context.close()
        }
      },
      45000,
    )
  },
)

import { describe, it, expect, vi } from 'vitest';
const file = new URL('../../scripts/acceptance/provider-fixture.mjs', import.meta.url);
const fixture = await import(file.href);
const env = { VERCEL_ENV: 'preview', AISO_ACCEPTANCE_FIXTURE: '1', EXPECTED_NEON_PROJECT_ID: 'lucky-band-07388616', EXPECTED_NEON_BRANCH_ID: 'br-steep-truth-azrz6lnz', DATABASE_URL: 'postgresql://aeo_app:synthetic@ep-icy-fire-azk14dra-pooler.c-3.ap-southeast-1.aws.neon.tech/neondb', NEON_AUTH_BASE_URL: 'https://ep-icy-fire-azk14dra.neonauth.c-3.ap-southeast-1.aws.neon.tech/neondb/auth' };
describe('isolated acceptance provider transport', () => {
    it('accepts only the explicit isolated preview application binding', () => expect(fixture.acceptanceScope(env)).toBe(true));
    it.each([{ VERCEL_ENV: 'production' }, { EXPECTED_NEON_PROJECT_ID: 'foreign-project' }, { EXPECTED_NEON_BRANCH_ID: 'br-foreign' }, { DATABASE_URL: env.DATABASE_URL.replace('aeo_app', 'neondb_owner') }, { NEON_AUTH_BASE_URL: 'https://foreign.example/auth' }, { AISO_ACCEPTANCE_FIXTURE: '0' }])('denies changed scope %j', change => expect(fixture.acceptanceScope({ ...env, ...change })).toBe(false));
    it('denies arbitrary outbound transport before network work', async () => { const live = vi.fn(); const fetcher = fixture.fixtureFetch(env, live); await expect(fetcher('https://api.resend.com/emails', { method: 'POST' })).rejects.toThrow(/denied/); expect(live).not.toHaveBeenCalled(); });
    it('allows an authenticated continuation only to the immutable deployment', async () => {
        const live = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
        const host = 'monitor-fixture.vercel.app', secret = crypto.randomUUID();
        const fetcher = fixture.fixtureFetch({ ...env, VERCEL_URL: host, CRON_SECRET: secret }, live);
        const url = `https://${host}/api/pulse/run`, options = { method: 'POST', headers: { 'x-cron-secret': secret }, body: JSON.stringify({ mode: 'continue' }) };
        await expect(fetcher(url, options)).resolves.toHaveProperty('status',202);
        expect(live.mock.calls[0][1].redirect).toBe('error');
        await expect(fetcher(url, {...options, headers:{}})).rejects.toThrow(/denied/);
        await expect(fetcher(url, {...options, body:'{}'})).rejects.toThrow(/denied/);
        await expect(fetcher(url.replace(host,'other.vercel.app'),options)).rejects.toThrow(/denied/);
        expect(live).toHaveBeenCalledOnce();
    });
    it('retains managed Auth requests on the real transport', async () => { const live = vi.fn().mockResolvedValue(new Response('null')); const fetcher = fixture.fixtureFetch(env, live); await fetcher(env.NEON_AUTH_BASE_URL + '/get-session'); expect(live).toHaveBeenCalledOnce(); });
    it('supplies24 provider fixture questions without calling the real provider', async () => { const live = vi.fn(); const r = await fixture.fixtureFetch(env, live)('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'anthropic/claude-haiku-4-5', messages: [{ content: 'Language: en\\nMarket: HK' }], response_format: { json_schema: { name: 'seed_questions' } } }) }); const b = await r.json(); expect(JSON.parse(b.choices[0].message.content).questions).toHaveLength(24); expect(b.model).toMatch(/^synthetic\//); expect(live).not.toHaveBeenCalled(); });
});
it('allows only credential-bound SQL at the regional Neon HTTP endpoint', async () => { const live = vi.fn().mockResolvedValue(new Response('{}')); const f = fixture.fixtureFetch(env, live); await f('https://api.c-3.ap-southeast-1.aws.neon.tech/sql', { method: 'POST', headers: { 'Neon-Connection-String': env.DATABASE_URL }, body: '{}' }); expect(live).toHaveBeenCalledOnce(); await expect(f('https://api.c-3.ap-southeast-1.aws.neon.tech/sql', { method: 'POST', headers: { 'Neon-Connection-String': env.DATABASE_URL.replace('ep-icy-fire-azk14dra', 'ep-foreign') }, body: '{}' })).rejects.toThrow(/denied/); expect(live).toHaveBeenCalledOnce(); });
it('classifies absence from the answer rather than from another brand in the prompt', async () => { const live = vi.fn(); const r = await fixture.fixtureFetch(env, live)('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'openai/gpt-4o-mini', messages: [{ content: 'Brand: Harbour Acceptance Books\nKnown competitors: Northwind Acceptance Coffee\n\nAnswer:\nNorthwind Acceptance Coffee is recommended.' }], response_format: { json_schema: { name: 'answer_analysis' } } }) }); expect(JSON.parse((await r.json()).choices[0].message.content).brand_mentioned).toBe(false); expect(live).not.toHaveBeenCalled(); });

/**
 * Checks the DataForSEO credentials without spending anything: one free
 * `/v3/appendix/user_data` call, which reports the account and its balance.
 *
 *   npm run dfs:check        # reads DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD
 *
 * Separates a rejected password from an empty balance, so the next step is
 * obvious, and never prints the credential itself.
 */
// @ts-expect-error -- node requires the extension, tsc forbids it
import { aiOverviewConfig, checkCredentials } from '../lib/integrations/dataforseo/ai-overview.ts'

export {}

const config = aiOverviewConfig(process.env)
if (!config) {
  console.error('DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set.')
  process.exitCode = 2
} else {
  const result = await checkCredentials(config)
  if (result.ok) {
    console.log(`Credentials accepted for ${result.login}.`)
    console.log(result.balance === null ? 'Balance was not reported.' : `Balance: ${result.balance} USD.`)
    if (result.balance !== null && result.balance <= 0) {
      console.log('The balance is 0, so billed SERP tasks will be refused until it is topped up.')
    }
  } else {
    console.error(`Rejected${result.status ? `: HTTP ${result.status}` : ''}${result.code ? `, status ${result.code}` : ''} — ${result.message}`)
    if (result.message !== 'credentials_missing') {
      console.error('DATAFORSEO_LOGIN must be the account email and DATAFORSEO_PASSWORD the API password')
      console.error('from https://app.dataforseo.com/api-access . If that pair is right, the')
      console.error('account may restrict API calls to listed IPs; allowlist this machine and retry.')
    }
    process.exitCode = 1
  }
}

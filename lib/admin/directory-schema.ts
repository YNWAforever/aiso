export const DIRECTORY_VIEWS = ['users', 'accounts', 'brands', 'scans', 'prompts', 'observations', 'runs', 'sources', 'work'] as const
export type DirectoryView = typeof DIRECTORY_VIEWS[number] | 'activation'
const ACCOUNT_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
export const DIRECTORY_COLUMNS: Record<DirectoryView, readonly string[]> = {
  users: ['name', 'email', 'role', 'status', 'created_at'],
  accounts: ['name', 'plan', 'status', 'users', 'brands', 'created_at'],
  brands: ['name', 'domain', 'industry', 'status', 'created_at'],
  scans: ['domain', 'status', 'score', 'created_at'],
  prompts: ['name', 'brand', 'category', 'language', 'market', 'active'],
  observations: ['name', 'brand', 'platform', 'week', 'mentioned', 'excerpt'],
  runs: ['brand', 'status', 'week', 'updated_at'],
  sources: ['name', 'brand', 'kind', 'version', 'active', 'updated_at'],
  work: ['name', 'brand', 'status', 'updated_at'],
  activation: ['brand', 'state', 'reason', 'week', 'active', 'expected', 'saved', 'classified', 'unresolved', 'first_useful_at', 'last_useful_at'],
}
export type DirectoryQuery = { view: DirectoryView; q: string; page: number; accountId: string | null }
export type DirectoryRow = { id: string; account_id: string | null; [key: string]: string | number | boolean | null }
export type DirectoryResult = { rows: DirectoryRow[]; view: DirectoryView; page: number; hasMore: boolean }
export const PAGE_SIZE = 25
export function requestsActivation(params: URLSearchParams): boolean {
  return params.getAll('view').includes('activation')
}
export function directoryViewsFor(accountId: string | null, enabled: boolean): readonly DirectoryView[] {
  return enabled && !!accountId && ACCOUNT_ID.test(accountId) ? [...DIRECTORY_VIEWS, 'activation'] : DIRECTORY_VIEWS
}
function unique(query: URLSearchParams, key: string) {
  const values = query.getAll(key)
  if (values.length > 1) throw new Error('Invalid directory query')
  return values[0]
}
export function parseDirectoryQuery(query: URLSearchParams, activationEnabled = false): DirectoryQuery {
  if (requestsActivation(query)) {
    if (!activationEnabled) throw new Error('Invalid directory query')
    const view = unique(query, 'view'), q = (unique(query, 'q') ?? '').trim(), rawPage = unique(query, 'page') ?? '1', accountId = unique(query, 'accountId')
    if (view !== 'activation' || !accountId || !ACCOUNT_ID.test(accountId) || q.length > 120 || !/^[1-9]\d{0,3}$/.test(rawPage)) throw new Error('Invalid directory query')
    return { view: 'activation', q, page: Number(rawPage), accountId: accountId.toLowerCase() }
  }
  const view = query.get('view') ?? 'users', q = (query.get('q') ?? '').trim(), rawPage = query.get('page') ?? '1', accountId = query.get('accountId') || null
  if (!DIRECTORY_VIEWS.some(v => v === view) || q.length > 120 || !/^[1-9]\d{0,3}$/.test(rawPage)
    || (accountId && !ACCOUNT_ID.test(accountId))) throw new Error('Invalid directory query')
  return { view: view as typeof DIRECTORY_VIEWS[number], q, page: Number(rawPage), accountId }
}

export function parseActivationCohortsQuery(query: URLSearchParams): { accountId: string } {
  const accountId = unique(query, 'accountId')
  if (!accountId || !ACCOUNT_ID.test(accountId)) throw new Error('Invalid directory query')
  return { accountId: accountId.toLowerCase() }
}

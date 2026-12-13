/**
 * Closed vocabularies for citation outreach. Each list is mirrored by a CHECK in
 * migration 121; __tests__/migrations/citation-outreach-migration.test.ts fails
 * if the two drift.
 */
export const PROMPT_PURPOSES = ['monitor', 'outreach'] as const
export type PromptPurpose = (typeof PROMPT_PURPOSES)[number]

export const OUTREACH_SHAPES = ['best_for', 'alternatives', 'versus'] as const
export type OutreachShape = (typeof OUTREACH_SHAPES)[number]

/** `skipped`: decided from the URL alone (owned, competitor or bare homepage), never read, never in the tab. */
export const PAGE_CHECK_OUTCOMES = ['read', 'skipped', 'disallowed', 'blocked', 'login', 'not_html', 'too_large', 'timeout', 'error'] as const
export type PageCheckOutcome = (typeof PAGE_CHECK_OUTCOMES)[number]

export const PAGE_TYPES = ['listicle', 'review', 'comparison', 'guide', 'news', 'homepage', 'directory', 'owned', 'competitor', 'other'] as const
export type PageType = (typeof PAGE_TYPES)[number]

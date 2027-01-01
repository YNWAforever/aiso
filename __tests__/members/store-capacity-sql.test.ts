import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const database = vi.hoisted(() => ({ sql: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => database.sql }))

import { createInvitation, setMemberActive } from '@/lib/members/store'
import { MAX_ACCOUNT_MEMBERS } from '@/lib/members/schema'

type Statement = { text: string; params: unknown[] }
let pg: PGlite
let transactions: Statement[][]

beforeEach(async () => {
  pg = new PGlite()
  transactions = []
  const tag = (parts: TemplateStringsArray, ...params: unknown[]): Statement => ({
    text: parts.reduce((sql, part, index) => sql + (index ? `$${index}` : '') + part, ''),
    params,
  })
  database.sql = Object.assign(tag, {
    transaction: async (statements: Statement[]) => {
      transactions.push(statements)
      return pg.transaction(async tx => {
        const results = []
        for (const statement of statements) {
          results.push((await tx.query(statement.text, statement.params)).rows)
        }
        return results
      })
    },
  }) as never
  await pg.exec(`
    create schema neon_auth;
    create table neon_auth."user"(id uuid primary key, email text);
    create table accounts(id uuid primary key);
    create table profiles(
      id uuid primary key,
      account_id uuid not null references accounts(id),
      deactivated_at timestamptz,
      deactivated_by uuid,
      created_at timestamptz not null default now()
    );
    create table account_invitations(
      id uuid primary key default gen_random_uuid(),
      account_id uuid not null references accounts(id),
      email text not null,
      invited_by uuid not null,
      invited_at timestamptz not null default now(),
      expires_at timestamptz not null,
      accepted_at timestamptz,
      accepted_profile_id uuid,
      revoked_at timestamptz,
      revoked_reason text,
      revoked_by uuid
    );
  `)
})

afterEach(async () => {
  await pg.close()
})

async function seed(active: number, inactive: number) {
  const accountId = randomUUID()
  await pg.query('insert into accounts values($1)', [accountId])
  const profiles = Array.from({ length: active + inactive }, (_, index) => ({
    id: randomUUID(),
    inactive: index >= active,
  }))
  for (const profile of profiles) {
    await pg.query(
      'insert into profiles(id,account_id,deactivated_at) values($1,$2,$3)',
      [profile.id, accountId, profile.inactive ? new Date() : null],
    )
  }
  return { accountId, active: profiles.slice(0, active), inactive: profiles.slice(active) }
}

describe('membership capacity SQL', () => {
  it('refuses to restore past the cap while keeping the member deactivated', async () => {
    const { accountId, active, inactive } = await seed(MAX_ACCOUNT_MEMBERS, 1)

    await expect(setMemberActive({
      accountId, actorId: active[0]!.id, profileId: inactive[0]!.id, active: true,
    })).resolves.toBe('limit_reached')

    const rows = await pg.query('select deactivated_at from profiles where id=$1', [inactive[0]!.id])
    expect((rows.rows[0] as { deactivated_at: unknown } | undefined)?.deactivated_at).not.toBeNull()
  })

  it('restores after another member is removed and a seat is free', async () => {
    const { accountId, active, inactive } = await seed(MAX_ACCOUNT_MEMBERS, 1)
    await expect(setMemberActive({
      accountId, actorId: active[0]!.id, profileId: active[1]!.id, active: false,
    })).resolves.toBe('updated')

    await expect(setMemberActive({
      accountId, actorId: active[0]!.id, profileId: inactive[0]!.id, active: true,
    })).resolves.toBe('updated')
    const rows = await pg.query('select count(*)::int as active from profiles where account_id=$1 and deactivated_at is null', [accountId])
    expect((rows.rows[0] as { active: number } | undefined)?.active).toBe(MAX_ACCOUNT_MEMBERS)
  })

  it('counts a live invitation as an occupied seat when restoring', async () => {
    const { accountId, active, inactive } = await seed(MAX_ACCOUNT_MEMBERS - 1, 1)
    await pg.query(
      "insert into account_invitations(account_id,email,invited_by,expires_at) values($1,'pending@example.com',$2,now()+interval '1 day')",
      [accountId, active[0]!.id],
    )

    await expect(setMemberActive({
      accountId, actorId: active[0]!.id, profileId: inactive[0]!.id, active: true,
    })).resolves.toBe('limit_reached')
  })

  it('serializes invitation capacity checks on the account row', async () => {
    const { accountId, active } = await seed(1, 0)

    await expect(createInvitation({
      accountId, invitedBy: active[0]!.id, email: 'new@example.com',
    })).resolves.toMatchObject({ kind: 'created' })

    expect(transactions).toHaveLength(1)
    expect(transactions[0]?.[0]?.text).toMatch(/from accounts where id = \$1::uuid for update/i)
    expect(transactions[0]?.[0]?.params).toEqual([accountId])
  })
})

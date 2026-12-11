import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  AppSecretLookupError,
  createAccountAppSecretResolver,
  toAccountAppSecret,
  WEBHOOK_LOOKUP_CHUNK_SIZE,
} from './account-app-secrets'
import { encrypt } from './encryption'

type Row = Record<string, unknown>

function fakeDb(rows: Row[], failOn?: string) {
  const queries: { table: string; columns: string; column: string; ids: string[] }[] = []
  const db = {
    from(table: string) {
      return {
        select(columns: string) {
          return {
            async in(column: string, ids: string[]) {
              queries.push({ table, columns, column, ids })
              if (column === failOn) return { data: null, error: { code: '57014' } }
              return { data: rows.filter((row) => ids.includes(String(row[column]))), error: null }
            },
          }
        },
      }
    },
  }
  return { db: db as unknown as SupabaseClient, queries }
}

describe('toAccountAppSecret', () => {
  it('falls back when no secret is stored', () => {
    expect(toAccountAppSecret(null)).toEqual({ kind: 'fallback' })
    expect(toAccountAppSecret('')).toEqual({ kind: 'fallback' })
  })

  it('decrypts a stored secret', () => {
    expect(toAccountAppSecret(encrypt('own-secret'))).toEqual({ kind: 'own', secret: 'own-secret' })
  })

  it('marks a secret that cannot be decrypted as unusable instead of falling back', () => {
    expect(toAccountAppSecret('not-a-ciphertext')).toEqual({ kind: 'unusable' })
  })
})

describe('createAccountAppSecretResolver', () => {
  const rows: Row[] = [
    { account_id: 'acct-a', phone_number_id: '111', waba_id: '900', app_secret: encrypt('secret-a') },
    { account_id: 'acct-b', phone_number_id: '222', waba_id: '901', app_secret: null },
  ]

  it('looks accounts up by phone number and WABA id and decrypts their secrets', async () => {
    const { db, queries } = fakeDb(rows)

    const accounts = await createAccountAppSecretResolver(db)({ phoneNumberIds: ['111'], wabaIds: ['901'] })

    expect(accounts).toEqual([
      { accountId: 'acct-a', phoneNumberId: '111', wabaId: '900', appSecret: { kind: 'own', secret: 'secret-a' } },
      { accountId: 'acct-b', phoneNumberId: '222', wabaId: '901', appSecret: { kind: 'fallback' } },
    ])
    expect(queries.every((query) => query.table === 'whatsapp_config')).toBe(true)
    expect(queries[0].columns).toBe('account_id, phone_number_id, waba_id, app_secret')
  })

  it('returns one row per account and number when both lookups find it', async () => {
    const { db } = fakeDb(rows)

    const accounts = await createAccountAppSecretResolver(db)({ phoneNumberIds: ['111'], wabaIds: ['900'] })

    expect(accounts.map((account) => account.accountId)).toEqual(['acct-a'])
  })

  it('never sends a non-numeric id from the unverified body to the database', async () => {
    const { db, queries } = fakeDb(rows)

    await createAccountAppSecretResolver(db)({ phoneNumberIds: ['111', '1),or(x.eq.1'], wabaIds: ['abc'] })

    expect(queries).toEqual([
      expect.objectContaining({ column: 'phone_number_id', ids: ['111'] }),
    ])
  })

  it('splits a large batch into bounded lookups instead of truncating it', async () => {
    const { db, queries } = fakeDb(rows)
    const ids = Array.from({ length: WEBHOOK_LOOKUP_CHUNK_SIZE + 5 }, (_, i) => String(1000 + i))

    await createAccountAppSecretResolver(db)({ phoneNumberIds: ids, wabaIds: [] })

    expect(queries.map((query) => query.ids.length)).toEqual([WEBHOOK_LOOKUP_CHUNK_SIZE, 5])
  })

  it('throws a typed error when the lookup fails so the webhook rejects the delivery', async () => {
    const { db } = fakeDb(rows, 'phone_number_id')

    await expect(
      createAccountAppSecretResolver(db)({ phoneNumberIds: ['111'], wabaIds: [] }),
    ).rejects.toBeInstanceOf(AppSecretLookupError)
  })
})

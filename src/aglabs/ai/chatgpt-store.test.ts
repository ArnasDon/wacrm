import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type ChatGptCredential } from './chatgpt'
import { freshCredential, sealCredential } from './chatgpt-store'

const { rpc, from, refreshTokens } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  refreshTokens: vi.fn(),
}))
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({ rpc, from }) }))
vi.mock('./chatgpt', async (importOriginal) => ({
  ...await importOriginal<typeof import('./chatgpt')>(),
  refreshTokens,
}))

function credential(overrides: Partial<ChatGptCredential> = {}): ChatGptCredential {
  return {
    v: 1,
    access: 'access-old',
    refresh: 'refresh-old',
    expires: Date.now() - 1_000,
    chatgptAccountId: 'chatgpt-old',
    accountId: 'crm-account',
    email: null,
    ...overrides,
  }
}

function storedCredential(initial: ChatGptCredential) {
  let encrypted = sealCredential(initial)
  from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: { provider: 'chatgpt', api_key: encrypted }, error: null }),
    }
    return query
  })
  rpc.mockImplementation(async (fn: string, params: { p_previous: string; p_replacement: string }) => {
    if (fn === 'aglabs_ai_oauth_lease') return { data: true, error: null }
    if (fn !== 'aglabs_save_chatgpt_refresh') throw new Error('unexpected RPC')
    if (params.p_previous !== encrypted) return { data: false, error: null }
    encrypted = params.p_replacement
    return { data: true, error: null }
  })
  return {
    current: () => encrypted,
    replace: (next: ChatGptCredential) => { encrypted = sealCredential(next) },
  }
}

describe('freshCredential', () => {
  beforeEach(() => vi.resetAllMocks())

  it('keeps the new connection when a refresh of the old token finishes later', async () => {
    const old = credential()
    const db = storedCredential(old)
    const current = credential({
      access: 'access-new',
      chatgptAccountId: 'chatgpt-new',
      expires: Date.now() + 60 * 60_000,
    })
    refreshTokens.mockImplementationOnce(async () => {
      db.replace(current)
      return { access_token: 'access-rotated', refresh_token: 'refresh-rotated', expires_in: 3600 }
    })

    await expect(freshCredential(old)).resolves.toEqual(current)
    expect(refreshTokens).toHaveBeenCalledExactlyOnceWith(old.refresh)
  })

  it('saves a rotated credential when the connection has stayed the same', async () => {
    const old = credential()
    const db = storedCredential(old)
    const before = db.current()
    refreshTokens.mockResolvedValue({ access_token: 'access-rotated', refresh_token: 'refresh-rotated', expires_in: 3600 })

    await expect(freshCredential(old)).resolves.toMatchObject({ access: 'access-rotated', refresh: 'refresh-rotated' })
    expect(db.current()).not.toBe(before)
  })

  it('never spends the refresh token when the database could not lock it', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'database unavailable' } })
    await expect(freshCredential(credential())).rejects.toMatchObject({ code: 'timeout' })
    const valid = credential({ expires: Date.now() + 30_000 })
    await expect(freshCredential(valid)).resolves.toBe(valid)
    expect(refreshTokens).not.toHaveBeenCalled()
  })
})

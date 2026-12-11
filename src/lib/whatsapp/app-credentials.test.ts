import { describe, expect, it } from 'vitest'
import {
  appCredentialsPatch,
  effectiveAppId,
  effectiveAppSecret,
  parseAppCredentialsInput,
} from './app-credentials'

const SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

describe('parseAppCredentialsInput', () => {
  it('keeps both stored values when the fields are left out', () => {
    expect(parseAppCredentialsInput({})).toEqual({ ok: true, appId: undefined, appSecret: undefined })
  })

  it('clears the app id with null or an empty string and the secret with null', () => {
    expect(parseAppCredentialsInput({ app_id: '', app_secret: null })).toEqual({
      ok: true,
      appId: null,
      appSecret: null,
    })
    expect(parseAppCredentialsInput({ app_id: null })).toMatchObject({ ok: true, appId: null })
  })

  it('treats a blank secret as unchanged so a masked field never wipes it', () => {
    expect(parseAppCredentialsInput({ app_secret: '   ' })).toMatchObject({ ok: true, appSecret: undefined })
  })

  it('trims and accepts a numeric app id and an alphanumeric secret', () => {
    expect(parseAppCredentialsInput({ app_id: ' 1234567890 ', app_secret: ` ${SECRET} ` })).toEqual({
      ok: true,
      appId: '1234567890',
      appSecret: SECRET,
    })
  })

  it.each([['12a'], ['+123'], [123], ['1'.repeat(33)]])('names app_id for the bad value %s', (appId) => {
    expect(parseAppCredentialsInput({ app_id: appId })).toEqual({ ok: false, field: 'app_id' })
  })

  it.each([['short'], ['has spaces inside it ok'], ['x'.repeat(129)], [42], ['abc$def0123456789']])(
    'names app_secret for the bad value %s',
    (appSecret) => {
      expect(parseAppCredentialsInput({ app_secret: appSecret })).toEqual({ ok: false, field: 'app_secret' })
    },
  )
})

describe('effective credentials', () => {
  it('prefers the submitted app id, then the stored one', () => {
    expect(effectiveAppId('1', '2')).toBe('1')
    expect(effectiveAppId(null, '2')).toBeNull()
    expect(effectiveAppId(undefined, '2')).toBe('2')
    expect(effectiveAppId(undefined, undefined)).toBeNull()
  })

  it('reads the stored secret only when none was submitted', () => {
    let reads = 0
    const readStored = () => {
      reads += 1
      return 'stored'
    }
    expect(effectiveAppSecret('typed', readStored)).toBe('typed')
    expect(effectiveAppSecret(null, readStored)).toBeNull()
    expect(reads).toBe(0)
    expect(effectiveAppSecret(undefined, readStored)).toBe('stored')
    expect(reads).toBe(1)
  })
})

describe('appCredentialsPatch', () => {
  it('only writes the columns the caller changed', () => {
    expect(appCredentialsPatch(undefined, undefined)).toEqual({})
    expect(appCredentialsPatch('1', 'cipher')).toEqual({ app_id: '1', app_secret: 'cipher' })
    expect(appCredentialsPatch(null, null)).toEqual({ app_id: null, app_secret: null })
  })
})

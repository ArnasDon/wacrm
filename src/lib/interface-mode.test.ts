import { describe, expect, it } from 'vitest'
import { isInterfaceMode, showNavigationItem } from './interface-mode'

describe('interface modes', () => {
  it('accepts only the two persisted modes', () => {
    expect(isInterfaceMode('simple')).toBe(true)
    expect(isInterfaceMode('full')).toBe(true)
    for (const value of [null, undefined, '', 'admin', {}, 1]) expect(isInterfaceMode(value)).toBe(false)
  })
  it('keeps essential navigation in the simple view', () => {
    for (const path of ['/dashboard', '/inbox', '/notifications', '/contacts', '/settings'])
      expect(showNavigationItem(path, 'simple')).toBe(true)
    for (const path of ['/pipelines', '/broadcasts', '/automations', '/flows', '/agents'])
      expect(showNavigationItem(path, 'simple')).toBe(false)
  })
  it('shows full navigation only after the account confirms full mode', () => {
    expect(showNavigationItem('/agents', 'full')).toBe(true)
    expect(showNavigationItem('/agents', undefined)).toBe(false)
    expect(showNavigationItem('/agents', null)).toBe(false)
    expect(showNavigationItem('/dashboard', undefined)).toBe(true)
  })
})

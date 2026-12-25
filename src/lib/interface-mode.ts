export type InterfaceMode = 'simple' | 'full'

export function isInterfaceMode(value: unknown): value is InterfaceMode {
  return value === 'simple' || value === 'full'
}

const SIMPLE_NAV = new Set(['/dashboard', '/inbox', '/notifications', '/contacts', '/settings'])

export function showNavigationItem(href: string, mode: InterfaceMode | null | undefined): boolean {
  return mode === 'full' || SIMPLE_NAV.has(href)
}

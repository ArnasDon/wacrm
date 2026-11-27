// Soft tint per person so lists scan by colour. Picked from the name, so
// the same contact always gets the same colour. Lives outside components/ui
// so `shadcn add/apply` cannot overwrite it.
// the same contact always gets the same colour. Explicit className wins.
const FALLBACK_TINTS = [
  "bg-rose-100 text-rose-700",
  "bg-amber-100 text-amber-800",
  "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700",
  "bg-violet-100 text-violet-700",
  "bg-teal-100 text-teal-700",
  "bg-orange-100 text-orange-700",
  "bg-indigo-100 text-indigo-700",
] as const

export function fallbackTint(children: unknown): string {
  if (typeof children !== "string" || !children) return "bg-muted text-muted-foreground"
  let h = 0
  for (const ch of children) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK_TINTS[h % FALLBACK_TINTS.length]
}

/**
 * Chip in a color someone picked, for tags and stages. The text leans towards
 * the page's own text color, so it stays legible whatever the color and mode.
 */
export function tagStyle(color: string) {
  return {
    backgroundColor: `${color}20`,
    color: `color-mix(in oklab, ${color} 50%, var(--foreground))`,
  };
}

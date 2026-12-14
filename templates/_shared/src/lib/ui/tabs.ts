/**
 * Which tab a key moves to in a tab list of `count` tabs (WAI-ARIA tabs
 * pattern): ←/→ wrap around, Home/End jump to the ends. Undefined for other keys.
 */
export function tabKeyTarget(index: number, key: string, count: number): number | undefined {
  if (count <= 0) return undefined;
  switch (key) {
    case 'ArrowRight':
      return (index + 1) % count;
    case 'ArrowLeft':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

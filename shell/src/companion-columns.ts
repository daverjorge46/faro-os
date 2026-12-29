// The animated screen's button groups.
/** Columns for the top group so that no button ends up alone on its row: 4 → 4, 5 → 3 + 2, 7 → 4 + 3. */
export function railColumns(count: number): number {
  if (count <= 4) return Math.max(1, count);
  if (count === 7 || count === 8) return 4;
  return 3;
}

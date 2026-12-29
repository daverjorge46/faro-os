// The animated screen's button groups.
/** Columns for the top group: three, as in the design (Inicio Cámara Modos / Jugar Planes Biblioteca), lined
 * up over Chat, Hablar and Atajos; four (no camera, say) sit in one row, so none is left alone. */
export function railColumns(count: number): number {
  if (count <= 4) return Math.max(1, count);
  return count >= 7 ? 4 : 3;
}

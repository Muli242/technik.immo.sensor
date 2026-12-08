const MIN_DISTANCE = 60;
const MAX_DURATION_MS = 800;
const HORIZONTAL_BIAS = 1.5;

/**
 * Wertet eine Wischgeste aus.
 * Liefert 1 für "nach links gewischt" (nächster Sensor), -1 für "nach rechts gewischt" (voriger Sensor),
 * sonst 0. Senkrechtes Scrollen und kurzes Antippen zählen nicht.
 */
export function swipeDirection(dx: number, dy: number, durationMs: number): -1 | 0 | 1 {
  if (durationMs > MAX_DURATION_MS) return 0;
  if (Math.abs(dx) < MIN_DISTANCE) return 0;
  if (Math.abs(dx) < Math.abs(dy) * HORIZONTAL_BIAS) return 0;
  return dx < 0 ? 1 : -1;
}

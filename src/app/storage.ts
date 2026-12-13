let frozen = false;

/** Sperrt weiteres Speichern (während einer Wiederherstellung, damit nichts überschrieben wird). */
export function freezeSaves(): void {
  frozen = true;
}

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  if (frozen) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Speichern ist optional */
  }
}

export function removeKey(key: string): void {
  if (frozen) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignorieren */
  }
}

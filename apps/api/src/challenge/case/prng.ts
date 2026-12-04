/**
 * Generador pseudoaleatorio determinista (mulberry32) para los datasets de los CASE: la misma
 * semilla produce exactamente las mismas filas. No es criptográfico ni necesita serlo.
 */
export class Prng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Flotante en [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Entero en [min, max] (ambos incluidos). */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Elemento al azar de una lista no vacía. */
  pick<T>(items: readonly T[]): T {
    const item = items[Math.floor(this.next() * items.length)];
    if (item === undefined) throw new Error('pick from an empty list');
    return item;
  }

  /** true con probabilidad p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Monto en centavos entre min y max (unidades), con sesgo hacia montos bajos. */
  cents(min: number, max: number): number {
    const u = this.next() ** 1.7;
    return Math.round((min + (max - min) * u) * 100);
  }
}

/** Centavos -> unidades con 2 decimales exactos. */
export function toUnits(cents: number): number {
  return Math.round(cents) / 100;
}

/** Unidades -> centavos (redondeo a 2 decimales). */
export function toCents(units: number): number {
  return Math.round(units * 100);
}

/** Fecha ISO (YYYY-MM-DD) + días, en UTC. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Días entre dos fechas ISO (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Número de 4 dígitos con ceros a la izquierda (referencias de línea). */
export function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

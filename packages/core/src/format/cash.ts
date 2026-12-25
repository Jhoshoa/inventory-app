// Montos de efectivo típicos de cada moneda (plan Internacional I2): los billetes para
// "pagó con…" en Vender y los montos rápidos para abrir caja. Una moneda que no está acá
// usa los de Bolivia.

const NOTES: Record<string, number[]> = {
  BOB: [10, 20, 50, 100, 200],
  PEN: [10, 20, 50, 100, 200],
  CLP: [1000, 2000, 5000, 10000, 20000],
  ARS: [1000, 2000, 10000, 20000],
  PYG: [10000, 20000, 50000, 100000],
  COP: [5000, 10000, 20000, 50000, 100000],
  MXN: [20, 50, 100, 200, 500, 1000],
  BRL: [5, 10, 20, 50, 100, 200],
  USD: [1, 5, 10, 20, 50, 100],
};

const OPENING: Record<string, number[]> = {
  BOB: [50, 100, 200],
  PEN: [50, 100, 200],
  CLP: [10000, 20000, 50000],
  ARS: [10000, 20000, 50000],
  PYG: [50000, 100000, 200000],
  COP: [50000, 100000, 200000],
  MXN: [200, 500, 1000],
  BRL: [50, 100, 200],
  USD: [20, 50, 100],
};

export function cashNotes(currency: string): number[] {
  return NOTES[currency] ?? NOTES.BOB;
}

export function openingQuickAmounts(currency: string): number[] {
  return OPENING[currency] ?? OPENING.BOB;
}

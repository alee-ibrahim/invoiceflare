/**
 * Money is always an integer number of minor units (laari for MVR, cents for
 * USD). Nothing in this app adds or multiplies floating-point amounts.
 */

export const CURRENCIES = ["MVR", "USD"] as const
export type Currency = (typeof CURRENCIES)[number]

/** Exchange rates are stored as MVR per unit of the currency, times this. */
export const FX_SCALE = 10_000
/** Quantities are stored in thousandths. */
export const QTY_SCALE = 1000

/**
 * Integer division of `numerator / denominator`, rounded half away from zero,
 * which is how amounts on paper are rounded (1.005 -> 1.01, -1.005 -> -1.01).
 */
export function divRound(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError("denominator must be positive")
  const sign = numerator < 0 ? -1 : 1
  const abs = Math.abs(numerator)
  const q = Math.floor(abs / denominator)
  const r = abs - q * denominator
  // `+ 0` turns -0 into 0.
  return sign * (r * 2 >= denominator ? q + 1 : q) + 0
}

/** Converts an amount in `currency` to MVR at `fx` (MVR per unit, times FX_SCALE). */
export function toMvr(amount: number, fx: number): number {
  if (fx === FX_SCALE) return amount
  return divRound(amount * fx, FX_SCALE)
}

/** "12,345.60". */
export function formatAmount(minor: number): string {
  const sign = minor < 0 ? "-" : ""
  const abs = Math.abs(minor)
  const whole = Math.floor(abs / 100)
  const cents = String(abs % 100).padStart(2, "0")
  return `${sign}${whole.toLocaleString("en-US")}.${cents}`
}

/** "12,345.60 MVR". */
export function formatMoney(minor: number, currency: string): string {
  return `${formatAmount(minor)} ${currency}`
}

/**
 * Parses what a person types ("1,234.5", "MVR 12", "12 MVR", "-3") into minor units.
 * Returns null for anything that is not a plain number with at most two decimals.
 */
export function parseMoney(text: string): number | null {
  const cleaned = text
    .replace(/[,\s]/g, "")
    .replace(/^(MVR|USD|Rf|\$)/i, "")
    .replace(/(MVR|USD)$/i, "")
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const negative = cleaned.startsWith("-")
  const [whole = "0", frac = ""] = cleaned.replace("-", "").split(".")
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"))
  return negative ? -minor : minor
}

/** Minor units to a plain decimal string for inputs and exports: 123456 -> "1234.56". */
export function minorToDecimal(minor: number): string {
  const sign = minor < 0 ? "-" : ""
  const abs = Math.abs(minor)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`
}

/** Thousandths to a short decimal: 2500 -> "2.5", 3000 -> "3". */
export function formatQuantity(milli: number): string {
  const sign = milli < 0 ? "-" : ""
  const abs = Math.abs(milli)
  const whole = Math.floor(abs / QTY_SCALE)
  const frac = String(abs % QTY_SCALE)
    .padStart(3, "0")
    .replace(/0+$/, "")
  return `${sign}${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`
}

/** "2.5" -> 2500. Up to three decimals; null otherwise. */
export function parseQuantity(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, "")
  if (!/^-?\d+(\.\d{1,3})?$/.test(cleaned)) return null
  const negative = cleaned.startsWith("-")
  const [whole = "0", frac = ""] = cleaned.replace("-", "").split(".")
  const milli = Number(whole) * QTY_SCALE + Number(frac.padEnd(3, "0"))
  return negative ? -milli : milli
}

/** Basis points as a percentage: 800 -> "8%", 1650 -> "16.5%". */
export function formatRate(bp: number): string {
  return `${(bp / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`
}

/** An exchange rate as typed ("15.42") to its stored form (154200). */
export function parseFx(text: string): number | null {
  const cleaned = text.trim()
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null
  const [whole = "0", frac = ""] = cleaned.split(".")
  const fx = Number(whole) * FX_SCALE + Number(frac.padEnd(4, "0"))
  return fx > 0 ? fx : null
}

export function formatFx(fx: number): string {
  return (fx / FX_SCALE).toFixed(4).replace(/0{1,2}$/, "")
}

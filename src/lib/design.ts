/**
 * A business's document design: whether its name is printed beside the logo,
 * how big the logo is, and an accent colour for the table header and totals.
 * Shared by the PDFs (src/server/pdf.ts) and the in-app preview.
 */

export type LogoSize = "s" | "m" | "l"

export interface DocumentDesign {
  /** Print the business name under the logo. Without a logo the name is always printed. */
  showName: boolean
  logoSize: LogoSize
  /** "#rrggbb", or "" for the default grey look. */
  accent: string
}

export const DEFAULT_DESIGN: DocumentDesign = { showName: true, logoSize: "m", accent: "" }

export const LOGO_SIZE_LABELS: Record<LogoSize, string> = { s: "Small", m: "Medium", l: "Large" }

/** The box a logo is scaled down to fit, in PDF points (never scaled up). "m" is the original look. */
export const LOGO_BOX: Record<LogoSize, { width: number; height: number }> = {
  s: { width: 80, height: 38 },
  m: { width: 110, height: 54 },
  l: { width: 170, height: 80 },
}

/** The logo's height in the in-app preview, in CSS pixels. */
export const LOGO_PREVIEW_HEIGHT: Record<LogoSize, number> = { s: 32, m: 48, l: 72 }

/** Accents offered in settings; any other "#rrggbb" is accepted too. */
export const ACCENT_PRESETS: Array<{ label: string; value: string }> = [
  { label: "Default grey", value: "" },
  { label: "Black", value: "#171717" },
  { label: "Navy", value: "#1e3a8a" },
  { label: "Blue", value: "#2563eb" },
  { label: "Teal", value: "#0f766e" },
  { label: "Green", value: "#15803d" },
  { label: "Maroon", value: "#9f1239" },
  { label: "Orange", value: "#c2410c" },
]

export const ACCENT_PATTERN = /^#[0-9a-f]{6}$/

/** The fitted size of a `width` × `height` logo for `size`, keeping its proportions. */
export function fitLogo(width: number, height: number, size: LogoSize) {
  const box = LOGO_BOX[size]
  const scale = Math.min(box.width / width, box.height / height, 1)
  return { width: width * scale, height: height * scale }
}

/** Whether the letterhead prints the business name: always when there is no logo to stand for it. */
export function letterheadShowsName(design: DocumentDesign, hasLogo: boolean): boolean {
  return design.showName || !hasLogo
}

export type Rgb = [number, number, number]

/** "#rrggbb" as 0..1 channels, or null for "" or anything malformed. */
export function hexToRgb(hex: string): Rgb | null {
  if (!ACCENT_PATTERN.test(hex)) return null
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** White text on a dark accent, near-black on a light one: whichever has more contrast. */
export function inkOn(accent: Rgb): "white" | "black" {
  const l = luminance(accent)
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "white" : "black"
}

/** `share` of the accent over white: the pale fill of the total rows. */
export function tint(accent: Rgb, share = 0.14): Rgb {
  return accent.map((c) => 1 - (1 - c) * share) as Rgb
}

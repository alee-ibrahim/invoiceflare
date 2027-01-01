import { expect, test, type Page } from "@playwright/test"

/**
 * Every page on a narrow phone: nothing scrolls sideways, and no two controls
 * (tabs, buttons, inputs, selects, links) sit on top of each other. Runs
 * against the seed's "palm" business.
 */

const B = "/b/palm"
const WIDTHS = [360, 412]
const REPORTS = ["pl", "aging", "customers", "items", "categories", "cash"]

async function firstLink(page: Page, list: string, pattern: RegExp) {
  await page.goto(B + list)
  const hrefs = await page
    .locator("main a[href]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))
  return hrefs.find((h) => pattern.test(h))
}

/** Horizontal overflow, and pairs of visible controls that overlap. */
function inspect() {
  const doc = document.documentElement
  const visibleBox = (el: Element) => {
    const s = getComputedStyle(el)
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return null
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return null
    const box = { l: r.left, t: r.top, r: r.right, b: r.bottom }
    // Clip by every scrolling or clipping ancestor, so a tab scrolled out of
    // its strip does not count.
    for (let p = el.parentElement; p; p = p.parentElement) {
      const ps = getComputedStyle(p)
      if (ps.display === "none") return null
      const pr = p.getBoundingClientRect()
      if (ps.overflowX !== "visible") {
        box.l = Math.max(box.l, pr.left)
        box.r = Math.min(box.r, pr.right)
      }
      if (ps.overflowY !== "visible") {
        box.t = Math.max(box.t, pr.top)
        box.b = Math.min(box.b, pr.bottom)
      }
    }
    return box.r - box.l < 1 || box.b - box.t < 1 ? null : box
  }
  const selector = [
    "button",
    "a[href]",
    "input:not([type=hidden])",
    "select",
    "textarea",
    "[role=tab]",
    "[data-slot=select-trigger]",
    "[data-slot=tabs-list]",
  ].join(",")
  const controls = [...document.querySelectorAll(selector)].flatMap((el) => {
    const box = visibleBox(el)
    return box ? [{ el, box }] : []
  })
  const name = (el: Element) =>
    (el.getAttribute("aria-label") ?? el.textContent).trim().replace(/\s+/g, " ").slice(0, 40)
  const overlaps: Array<string> = []
  controls.forEach((a, i) => {
    for (const b of controls.slice(i + 1)) {
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      const w = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l)
      const h = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t)
      if (w > 2 && h > 2) overlaps.push(`"${name(a.el)}" overlaps "${name(b.el)}"`)
    }
  })
  return { overflow: doc.scrollWidth - doc.clientWidth, overlaps }
}

/**
 * A business that is not GST-registered ("cove"): no page or form says GST
 * or "tax invoice", beyond its customers' own TINs. Settings is left out: it holds the switch. So is the
 * invoice issued before the switch, which keeps the GST it charged.
 */
test("GST off: nothing mentions GST", async ({ page }) => {
  const C = "/b/cove"
  const problems: Array<string> = []
  const check = async (where: string, scope = "body") => {
    const found = await page.locator(scope).evaluate((root) => {
      const attrs = [...root.querySelectorAll("[placeholder], [aria-label]")].flatMap((el) => [
        el.getAttribute("placeholder") ?? "",
        el.getAttribute("aria-label") ?? "",
      ])
      // A customer's own TIN (1000…GST…, in the seed) is shown to every business.
      const text = [(root as HTMLElement).innerText, ...attrs]
        .join("\n")
        .replace(/1000\d{3}GST\d{3}/g, "")
      return (
        text.match(/.*(GST|supplier TIN|tax invoice|out.of.scope|zero-rated|input tax).*/gi) ?? []
      )
    })
    for (const line of found) problems.push(`${where}: ${line.trim()}`)
  }
  const paths = [
    "",
    "/invoices",
    "/invoices/new",
    "/quotes",
    "/quotes/new",
    "/credit-notes",
    "/credit-notes/new",
    "/customers",
    "/customers/new",
    "/expenses",
    "/products",
    "/projects",
    "/payments",
    "/recurring",
    "/recurring/new",
    "/mira",
    "/import",
    ...REPORTS.map((r) => `/reports?report=${r}`),
  ]
  const lists = ["invoices", "quotes", "credit-notes", "customers", "projects", "recurring"]
  for (const list of lists) {
    await page.goto(`${C}/${list}`, { waitUntil: "networkidle" })
    const hrefs = await page
      .locator("main a[href]")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))
    const first = hrefs.find((h) => new RegExp(`^${C}/${list}/\\w{16}$`).test(h))
    if (first) paths.push(first.slice(C.length))
  }
  for (const path of paths) {
    await page.goto(C + path, { waitUntil: "networkidle" })
    await check(path || "/")
  }
  for (const [path, button] of [
    ["/expenses", "Record expense"],
    ["/products", "Add product"],
  ] as const) {
    await page.goto(C + path, { waitUntil: "networkidle" })
    await page.getByRole("button", { name: button }).first().click()
    await page.getByRole("dialog").waitFor()
    await check(`${path} dialog`, "[role=dialog]")
  }
  expect(problems).toEqual([])
})

/**
 * A dialog taller than the screen scrolls inside itself under a finger, from
 * its title to its last button: portrait, landscape, and with a keyboard open.
 */
for (const [width, height] of [
  [360, 740],
  [740, 360],
  [390, 400],
] as const) {
  test.describe(`dialogs at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height } })

    test("title and buttons can be scrolled to", async ({ page }) => {
      const cdp = await page.context().newCDPSession(page)
      const swipe = async (from: number, to: number) => {
        const at = (y: number) => [{ x: width / 2, y: height * y }]
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) })
        for (let i = 1; i <= 8; i++) {
          const touchPoints = at(from + ((to - from) * i) / 8)
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints })
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      }
      const invoice = await firstLink(page, "/invoices", /^\/b\/palm\/invoices\/\w{16}$/)
      const customer = await firstLink(page, "/customers", /^\/b\/palm\/customers\/\w{16}$/)
      for (const [path, button, message] of [
        [invoice!, "Send", "#send-message"],
        [customer!, "Email", "#ss-msg"],
        [`${B}/users`, "Add person", null],
        ["/businesses", "New business", null],
      ] as const) {
        await page.goto(path, { waitUntil: "networkidle" })
        if (path === customer) await page.getByRole("tab", { name: "Statement" }).click()
        await page.getByRole("button", { name: button }).first().click()
        const dialog = page.getByRole("dialog")
        if (message) await dialog.locator(message).fill("A made-up line.\n".repeat(30))
        const title = dialog.locator("[data-slot=dialog-title]")
        const last = dialog.locator("[data-slot=dialog-footer] button").last()
        for (const [target, from, to] of [
          [last, 0.75, 0.2],
          [title, 0.25, 0.8],
        ] as const) {
          await expect(async () => {
            await swipe(from, to)
            await expect(target).toBeInViewport({ ratio: 1, timeout: 300 })
          }, `${path}: ${button}`).toPass({ timeout: 20_000 })
        }
      }
    })
  })
}

for (const width of WIDTHS) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 } })

    test("no sideways scroll, no overlapping controls", async ({ page }) => {
      const pages = [
        B,
        `${B}/invoices`,
        `${B}/invoices/new`,
        `${B}/quotes`,
        `${B}/quotes/new`,
        `${B}/credit-notes`,
        `${B}/customers`,
        `${B}/customers/new`,
        `${B}/expenses`,
        `${B}/products`,
        `${B}/projects`,
        `${B}/payments`,
        `${B}/recurring`,
        `${B}/recurring/new`,
        `${B}/mira`,
        "/b/reef/mira",
        "/b/cove",
        "/b/cove/mira",
        "/b/cove/invoices/new",
        "/b/cove/recurring/new",
        "/b/cove/expenses",
        "/b/cove/products",
        "/b/cove/settings",
        `${B}/settings`,
        `${B}/users`,
        `${B}/audit`,
        `${B}/import`,
        "/businesses",
        ...REPORTS.map((r) => `${B}/reports?report=${r}`),
      ]
      for (const [list, pattern] of [
        ["/invoices", /^\/b\/palm\/invoices\/\w{16}$/],
        ["/quotes", /^\/b\/palm\/quotes\/\w{16}$/],
        ["/credit-notes", /^\/b\/palm\/credit-notes\/\w{16}$/],
        ["/customers", /^\/b\/palm\/customers\/\w{16}$/],
        ["/projects", /^\/b\/palm\/projects\/\w{16}$/],
      ] as const) {
        const href = await firstLink(page, list, pattern)
        if (href) pages.push(href)
      }

      const problems: Array<string> = []
      for (const path of pages) {
        await page.goto(path, { waitUntil: "networkidle" })
        const tabs = page.getByRole("tab")
        const count = await tabs.count()
        // Each tab of a page, so a wrapped or overflowing tab list shows up.
        for (let t = 0; t < Math.max(1, count); t++) {
          if (count) await tabs.nth(t).click()
          const { overflow, overlaps } = await page.evaluate(inspect)
          const where = count ? `${path} (tab ${t + 1})` : path
          if (overflow > 0) problems.push(`${where}: scrolls sideways by ${overflow} px`)
          for (const o of overlaps) problems.push(`${where}: ${o}`)
          if (path.includes("/reports")) break
        }
      }
      expect(problems).toEqual([])
    })
  })
}

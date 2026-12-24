/** Small standalone HTML pages the Worker answers with itself (no React, no assets). */

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  )

/** `body` is trusted markup: escape anything interpolated into it. */
export function htmlPage(title: string, body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 36rem; margin: 15vh auto; padding: 0 1.25rem; }
  h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
  p, li { opacity: .85; overflow-wrap: anywhere; }
  p { margin: 0 0 1rem; }
  code { font-size: .9em; }
  table td { border-bottom: 1px solid rgba(127,127,127,.2); }
  h2 { font-size: 1rem; margin: 1.5rem 0 .5rem; }
  a.button { display: inline-block; padding: .6rem 1.1rem; border-radius: .5rem; background: #171717; color: #fff;
             text-decoration: none; margin: 0 .25rem .5rem 0; min-height: 44px; box-sizing: border-box; line-height: 1.5; }
  a.button.secondary { background: transparent; color: inherit; border: 1px solid rgba(127,127,127,.4); }
  .paid { width: fit-content; margin: 1.25rem auto; padding: .4rem 1.25rem; border: 3px double; border-radius: .5rem;
          color: #047857; opacity: .9; transform: rotate(-8deg); text-align: center; font-weight: 600; font-size: .75rem; line-height: 1; }
  .paid b { display: block; font-size: 1.5rem; line-height: 1; font-weight: 800; letter-spacing: .1em; margin-bottom: .25rem; }
  @media (prefers-color-scheme: dark) { a.button { background: #fafafa; color: #171717; } .paid { color: #34d399; } }
  button { font: inherit; padding: .5rem 1rem; border-radius: .5rem; border: 0; cursor: pointer;
           background: #dc2626; color: #fff; }
</style>
</head>
<body>${body}</body>
</html>`
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

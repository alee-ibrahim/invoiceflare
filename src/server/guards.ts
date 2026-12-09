/** Request guards for the console host, kept apart from the Worker entry so they can be tested. */
import { AppError, errorResponse } from "./errors"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export const forbidden = (message: string) => errorResponse(new AppError(403, "FORBIDDEN", message))

/**
 * Refuses a request another site could have made with the viewer's Access
 * cookie. These checks are the Worker's own and do not rely on Access or on
 * TanStack Start's own CSRF handling, which also run.
 *
 *  - A state-changing request must come from this origin. Browsers send
 *    `Origin` (and `Sec-Fetch-Site`) on every such request.
 *  - A server function call must carry `x-tsr-serverfn: true`, a custom
 *    header, which another site can send only after a CORS preflight that this
 *    Worker never grants. That also covers GET calls, such as an <img> tag.
 */
export function crossSiteRefusal(request: Request, url: URL): Response | null {
  const unsafe = !SAFE_METHODS.has(request.method)
  const origin = request.headers.get("Origin")
  if (unsafe && origin !== null && origin !== url.origin) {
    return forbidden("Cross-origin requests are not accepted.")
  }
  const fetchSite = request.headers.get("Sec-Fetch-Site")
  if (unsafe && fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") {
    return forbidden("Cross-site requests are not accepted.")
  }
  if (url.pathname.startsWith("/_serverFn/") && request.headers.get("x-tsr-serverfn") !== "true") {
    return forbidden("Not a server function call.")
  }
  return null
}

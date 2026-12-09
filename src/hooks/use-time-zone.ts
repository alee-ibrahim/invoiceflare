import * as React from "react"
import { useAppInfo } from "@/hooks/use-app-info"

/** The browser's IANA time zone. Client only. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** For loaders, which also run on the server: the browser's zone, or undefined there. */
export function loaderTimeZone(): string | undefined {
  return typeof window === "undefined" ? undefined : browserTimeZone()
}

const noSubscribe = () => () => undefined

/**
 * The zone every date on screen is shown in: the browser's.
 *
 * The server renders the first HTML before it can ask the browser, so it uses
 * its best guess (the zone the browser reported last visit, else where
 * Cloudflare places the IP). React hydrates with that same guess, then
 * re-renders with the browser's own zone, so the two never mismatch.
 */
export function useTimeZone(): string {
  const { timeZone: serverGuess } = useAppInfo()
  return React.useSyncExternalStore(noSubscribe, browserTimeZone, () => serverGuess)
}

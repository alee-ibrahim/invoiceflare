/**
 * Light, dark, or system (the default).
 *
 * The cascade has one switch: the `dark` class on <html>. styles.css derives
 * every colour, the `dark:` variant and `color-scheme` from that class alone and
 * contains no `prefers-color-scheme` query, so the OS setting can never override
 * an explicit choice. The OS is consulted only here, in script, and only while
 * the choice is "system".
 */
import * as React from "react"

export type ThemePreference = "light" | "dark" | "system"
export type ResolvedTheme = "light" | "dark"

const STORAGE_KEY = "theme"
const QUERY = "(prefers-color-scheme: dark)"

/**
 * Runs in <head> before first paint, so a dark page never flashes light. Kept
 * free of imports: it is serialised as-is.
 */
export const themeScript = `(function(){try{var p=localStorage.getItem("${STORAGE_KEY}");if(p!=="light"&&p!=="dark")p="system";var d=p==="dark"||(p==="system"&&matchMedia("${QUERY}").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.dataset.themePreference=p}catch(e){}})()`

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === "light" || value === "dark" ? value : "system"
  } catch {
    return "system"
  }
}

/** This tab's own changes; other tabs announce theirs with a storage event. */
const preferenceListeners = new Set<() => void>()

function subscribePreference(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onChange()
  }
  preferenceListeners.add(onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    preferenceListeners.delete(onChange)
    window.removeEventListener("storage", onStorage)
  }
}

function subscribeSystem(onChange: () => void) {
  const media = window.matchMedia(QUERY)
  media.addEventListener("change", onChange)
  return () => media.removeEventListener("change", onChange)
}

/** Applies a theme without animating every colour transition on the page. */
function apply(resolved: ResolvedTheme, preference: ThemePreference) {
  const root = document.documentElement
  root.dataset.themePreference = preference
  if (root.classList.contains("dark") === (resolved === "dark")) return
  const style = document.createElement("style")
  style.textContent = "*,*::before,*::after{transition:none!important}"
  document.head.appendChild(style)
  root.classList.toggle("dark", resolved === "dark")
  // Force a style flush before transitions come back.
  void window.getComputedStyle(root).getPropertyValue("opacity")
  requestAnimationFrame(() => style.remove())
}

interface ThemeContextValue {
  preference: ThemePreference
  resolved: ResolvedTheme
  setPreference: (preference: ThemePreference) => void
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null)

function setPreference(next: ThemePreference) {
  try {
    if (next === "system") localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // Storage blocked: nothing to remember it in.
  }
  for (const listener of preferenceListeners) listener()
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // The server cannot know either value. The head script has already painted
  // the right theme, so these only need to agree with it after hydration.
  const preference = React.useSyncExternalStore(
    subscribePreference,
    readPreference,
    () => "system" as const
  )
  const systemDark = React.useSyncExternalStore(
    subscribeSystem,
    () => window.matchMedia(QUERY).matches,
    () => false
  )
  const resolved: ResolvedTheme =
    preference === "system" ? (systemDark ? "dark" : "light") : preference

  React.useEffect(() => apply(resolved, preference), [resolved, preference])

  const value = React.useMemo(
    () => ({ preference, resolved, setPreference }),
    [preference, resolved]
  )
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const value = React.useContext(ThemeContext)
  if (!value) throw new Error("useTheme needs a ThemeProvider")
  return value
}

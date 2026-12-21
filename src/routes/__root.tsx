import { HeadContent, Link, Outlet, Scripts, createRootRoute } from "@tanstack/react-router"
import * as React from "react"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { getMeFn } from "@/functions"
import { ThemeProvider, themeScript, useTheme } from "@/lib/theme"
import appCss from "../styles.css?url"

export const Route = createRootRoute({
  // Who is signed in and which businesses they belong to.
  loader: () => getMeFn(),
  staleTime: 30_000,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "robots", content: "noindex" },
      { title: "invoiceflare" },
      // Installable app (public/pwa, public/sw.js).
      { name: "theme-color", content: "#ffffff", media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: "#0a0a0a", media: "(prefers-color-scheme: dark)" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "invoiceflare" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      // Every path is behind Access: send its cookie with the manifest request too.
      { rel: "manifest", href: "/pwa/manifest.webmanifest", crossOrigin: "use-credentials" },
      { rel: "apple-touch-icon", href: "/pwa/apple-touch-icon.png" },
    ],
    scripts: [{ children: themeScript }],
  }),
  notFoundComponent: () => (
    <div className="py-16 text-center">
      <h1 className="text-lg font-medium">Page not found</h1>
      <p className="text-sm text-muted-foreground">There is nothing at this address.</p>
      <Button className="mt-4" variant="outline" nativeButton={false} render={<Link to="/" />}>
        Go to the start
      </Button>
    </div>
  ),
  errorComponent: ({ error }) => (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <h1 className="text-lg font-medium">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        {error instanceof Error ? error.message : "Unknown error"}
      </p>
      <Button className="mt-4" variant="outline" nativeButton={false} render={<Link to="/" />}>
        Go to the start
      </Button>
    </div>
  ),
  shellComponent: RootDocument,
  component: Outlet,
})

/**
 * The service worker (public/sw.js) makes the app installable and shows an
 * offline page; it caches only hashed build files, never business data.
 */
function useServiceWorker() {
  React.useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Signed out or offline: the next page load tries again.
    })
  }, [])
}

function RootDocument({ children }: { children: React.ReactNode }) {
  useServiceWorker()
  return (
    // The head script sets the theme class before React hydrates.
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider>
            {children}
            <ThemedToaster />
          </TooltipProvider>
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}

/** The registry Toaster reads next-themes; hand it this app's resolved theme instead. */
function ThemedToaster() {
  const { resolved } = useTheme()
  return <Toaster theme={resolved} position="bottom-right" />
}

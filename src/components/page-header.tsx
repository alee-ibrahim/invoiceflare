import type * as React from "react"

/** Title, one line of context, and the page's main actions. */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  eyebrow?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-0.5 text-xs text-muted-foreground sm:mb-1 sm:text-sm">{eyebrow}</div>
        )}
        <h1 className="text-lg font-semibold tracking-tight text-balance sm:text-2xl">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** The content column: comfortable on phones, capped on wide screens. */
export function Page({
  children,
  width = "wide",
}: {
  children: React.ReactNode
  width?: "wide" | "narrow"
}) {
  return (
    <div
      className={
        width === "narrow"
          ? "mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 sm:gap-6"
          : "mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4 sm:gap-6"
      }
    >
      {children}
    </div>
  )
}

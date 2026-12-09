import { cn } from "cn"
import * as React from "react"
import { TabsList } from "@/components/ui/tabs"

/**
 * A tab list on one row that scrolls sideways inside itself when the tabs do
 * not fit, so it never wraps onto what follows it and never widens the page.
 * The active tab is kept in view.
 */
export function TabStrip({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const strip = ref.current
    const active = strip?.querySelector<HTMLElement>("[data-slot=tabs-trigger][data-active]")
    if (!strip || !active) return
    const a = active.getBoundingClientRect()
    const s = strip.getBoundingClientRect()
    if (a.left < s.left || a.right > s.right)
      strip.scrollLeft += a.left - s.left - (s.width - a.width) / 2
  })
  return (
    <div
      ref={ref}
      data-slot="tab-strip"
      className={cn("max-w-full min-w-0 [scrollbar-width:thin] overflow-x-auto", className)}
    >
      <TabsList className="w-max flex-nowrap">{children}</TabsList>
    </div>
  )
}

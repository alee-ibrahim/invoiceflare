import { useNavigate, useRouter } from "@tanstack/react-router"
import type * as React from "react"
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"

/**
 * The pages to offer: always the first and last, the current page with one
 * neighbour each side, and an ellipsis for each gap of two or more. A gap of
 * exactly one page shows that page, since an ellipsis would hide no more.
 */
export function pageWindow(page: number, pageCount: number): Array<number | "ellipsis"> {
  const wanted = new Set([1, pageCount, page - 1, page, page + 1])
  const pages = [...wanted].filter((p) => p >= 1 && p <= pageCount).sort((a, b) => a - b)
  const out: Array<number | "ellipsis"> = []
  let previous = 0
  for (const p of pages) {
    if (p - previous === 2) out.push(previous + 1)
    else if (p - previous > 2) out.push("ellipsis")
    out.push(p)
    previous = p
  }
  return out
}

/**
 * Page links for a route whose search params carry `page`. Each is a real link
 * (open in a new tab works) that navigates client-side on a plain click.
 */
export function DataPagination({
  page,
  pageCount,
  param = "page",
}: {
  page: number
  pageCount: number
  /** The search param that holds the page number. */
  param?: string
}) {
  const router = useRouter()
  const navigate = useNavigate()
  if (pageCount <= 1) return null

  const linkProps = (target: number): React.ComponentProps<"a"> => {
    const search = (prev: Record<string, unknown>) => ({ ...prev, [param]: target })
    const href = router.buildLocation({ to: ".", search: search as never }).href
    return {
      href,
      onClick: (event) => {
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        ) {
          return
        }
        event.preventDefault()
        void navigate({ to: ".", search: search as never })
      },
    }
  }

  const disabled = (off: boolean) =>
    off ? { "aria-disabled": true, tabIndex: -1, className: "pointer-events-none opacity-50" } : {}

  return (
    <Pagination>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious {...linkProps(Math.max(1, page - 1))} {...disabled(page <= 1)} />
        </PaginationItem>
        {pageWindow(page, pageCount).map((p, i) =>
          p === "ellipsis" ? (
            <PaginationItem key={`gap-${i}`}>
              <PaginationEllipsis />
            </PaginationItem>
          ) : (
            <PaginationItem key={p}>
              <PaginationLink {...linkProps(p)} isActive={p === page}>
                {p}
              </PaginationLink>
            </PaginationItem>
          )
        )}
        <PaginationItem>
          <PaginationNext
            {...linkProps(Math.min(pageCount, page + 1))}
            {...disabled(page >= pageCount)}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  )
}

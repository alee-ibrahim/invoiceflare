/**
 * One TanStack Table model, two presentations: a fixed-layout table when its
 * container is wide enough for the columns (`wideAt`, a container query, so a
 * sidebar or a narrow column counts), and a stack of cards below that. Neither can scroll
 * sideways: the table's columns share the width it has (cells truncate), and
 * each card is a single column.
 *
 * Which presentation shows is decided by CSS alone, so the server-rendered page
 * is already right at every width.
 */
import type { Cell, ReactTable, RowData, TableFeatures } from "@tanstack/react-table"
import { FlexRender } from "@tanstack/react-table"
import { cn } from "cn"
import type * as React from "react"
import { Card, CardContent } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

export interface ColumnLayout {
  /** Width and alignment in the table, e.g. "w-32 text-right". */
  className?: string
  /**
   * Its place on a card. Cards are two lines: `title` on the left of the first
   * with any `badge`s and the `actions` corner on its right; `subtitle` on the
   * left of the second over a small muted `meta` line, and the `amount`s on the
   * right. A labelled `field` gets a row of its own below (avoid: it makes cards
   * tall); `hidden` stays off the card; `select` (a tick box) goes before the
   * title. Default: `field`.
   */
  card?:
    | "title"
    | "badge"
    | "subtitle"
    | "meta"
    | "amount"
    | "actions"
    | "select"
    | "field"
    | "hidden"
  /** A short label before the value on a card ("Due", "Balance"). */
  cardLabel?: string
  /**
   * Whether the cell shows on a card, from its row. By default `meta` and
   * `amount` cells are left off when empty (null, "" or 0).
   */
  cardShow?: (row: never) => boolean
}

type Slot = NonNullable<ColumnLayout["card"]>

/** Literal class names, so Tailwind sees them. */
const WIDE = {
  "3xl": { table: "@3xl:block", cards: "@3xl:hidden" },
  "4xl": { table: "@4xl:block", cards: "@4xl:hidden" },
  "5xl": { table: "@5xl:block", cards: "@5xl:hidden" },
} as const

export function DataTable<TFeatures extends TableFeatures, TData extends RowData>({
  table,
  layout,
  empty,
  label,
  wideAt = "4xl",
}: {
  table: ReactTable<TFeatures, TData>
  layout: Partial<Record<string, ColumnLayout>>
  /** Shown instead of the table when there are no rows. */
  empty: React.ReactNode
  /** An accessible name for the table. */
  label: string
  /** The container width from which the table shows instead of cards. */
  wideAt?: keyof typeof WIDE
}) {
  const rows = table.getRowModel().rows
  if (rows.length === 0) return <>{empty}</>

  const headerText = (cell: Cell<TFeatures, TData, unknown>) => {
    const header = cell.column.columnDef.header
    return typeof header === "string" ? header : cell.column.id
  }

  return (
    <div className="@container min-w-0">
      <div className={cn("hidden overflow-hidden rounded-lg border", WIDE[wideAt].table)}>
        <Table className="table-fixed" aria-label={label}>
          <TableHeader className="bg-muted/50">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn("px-3", layout[header.column.id]?.className)}
                  >
                    {header.isPlaceholder ? null : <FlexRender header={header} />}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={cn(
                      "px-3",
                      // Text truncates with an ellipsis; a cell of controls must never be cut.
                      layout[cell.column.id]?.card === "actions" ||
                        layout[cell.column.id]?.card === "select"
                        ? "overflow-visible"
                        : "truncate",
                      layout[cell.column.id]?.className
                    )}
                  >
                    <FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul
        className={cn("grid grid-cols-1 gap-2 @xl:grid-cols-2", WIDE[wideAt].cards)}
        aria-label={label}
      >
        {rows.map((row) => {
          const cells = row.getAllCells().filter((cell) => {
            const l = layout[cell.column.id]
            const slot = l?.card ?? "field"
            if (slot === "hidden") return false
            if (l?.cardShow) return (l.cardShow as (r: TData) => boolean)(row.original)
            if (slot !== "meta" && slot !== "amount") return true
            const v = cell.getValue()
            return v !== null && v !== undefined && v !== "" && v !== 0
          })
          const of = (slot: Slot) =>
            cells.filter((c) => (layout[c.column.id]?.card ?? "field") === slot)
          const [title] = of("title")
          const [select] = of("select")
          const [actions] = of("actions")
          const badges = of("badge")
          const [subtitle] = of("subtitle")
          const meta = of("meta")
          // The main figure (no label) first, labelled ones ("Balance", "GST") under it.
          const amounts = of("amount").sort(
            (a, b) =>
              Number(Boolean(layout[a.column.id]?.cardLabel)) -
              Number(Boolean(layout[b.column.id]?.cardLabel))
          )
          const fields = of("field")
          const labelled = (cell: (typeof cells)[number]) => {
            const text = layout[cell.column.id]?.cardLabel
            return (
              <>
                {text && <span className="mr-1 text-muted-foreground">{text}</span>}
                <FlexRender cell={cell} />
              </>
            )
          }
          return (
            <li key={row.id} className="min-w-0">
              <Card size="sm" className="gap-1">
                <CardContent className="flex flex-col gap-1">
                  {(title || actions || select || badges.length > 0) && (
                    <div className="flex min-h-6 min-w-0 items-center gap-2">
                      {select && (
                        <div className="flex shrink-0 items-center pr-1">
                          <FlexRender cell={select} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 truncate font-medium">
                        {title && <FlexRender cell={title} />}
                      </div>
                      {badges.map((cell) => (
                        <div key={cell.id} className="shrink-0">
                          <FlexRender cell={cell} />
                        </div>
                      ))}
                      {actions && (
                        <div className="-my-1 -mr-1 shrink-0">
                          <FlexRender cell={actions} />
                        </div>
                      )}
                    </div>
                  )}
                  {(subtitle || meta.length > 0 || amounts.length > 0) && (
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        {subtitle && (
                          <div className="truncate">
                            <FlexRender cell={subtitle} />
                          </div>
                        )}
                        {meta.length > 0 && (
                          <div className="truncate text-xs text-muted-foreground">
                            {meta.map((cell, i) => (
                              <span key={cell.id}>
                                {i > 0 && " · "}
                                {labelled(cell)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {amounts.length > 0 && (
                        <div className="flex shrink-0 flex-col items-end text-right">
                          {amounts.map((cell, i) => (
                            <div key={cell.id} className={cn(i > 0 && "text-xs")}>
                              {labelled(cell)}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {fields.length > 0 && (
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
                      {fields.map((cell) => (
                        <div key={cell.id} className="contents">
                          <dt className="text-muted-foreground">{headerText(cell)}</dt>
                          <dd className="min-w-0 truncate text-right">
                            <FlexRender cell={cell} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </CardContent>
              </Card>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

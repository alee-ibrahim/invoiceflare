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
   * Its place on a card: the `title` line, the `actions` corner, a labelled
   * `field`, or `hidden`. Default: `field`.
   */
  card?: "title" | "actions" | "field" | "hidden"
}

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
                      layout[cell.column.id]?.card === "actions" ? "overflow-visible" : "truncate",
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

      <ul className={cn("grid gap-3 @xl:grid-cols-2", WIDE[wideAt].cards)} aria-label={label}>
        {rows.map((row) => {
          const cells = row.getAllCells()
          const place = (cell: (typeof cells)[number]) => layout[cell.column.id]?.card ?? "field"
          const title = cells.find((c) => place(c) === "title")
          const actions = cells.find((c) => place(c) === "actions")
          const fields = cells.filter((c) => place(c) === "field")
          return (
            <li key={row.id}>
              <Card size="sm">
                <CardContent className="flex flex-col gap-3">
                  {(title ?? actions) && (
                    <div className="flex min-w-0 items-start gap-2">
                      <div className="min-w-0 flex-1 font-medium">
                        {title && <FlexRender cell={title} />}
                      </div>
                      {actions && (
                        <div className="-mt-1 -mr-1 shrink-0">
                          <FlexRender cell={actions} />
                        </div>
                      )}
                    </div>
                  )}
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
                    {fields.map((cell) => (
                      <div key={cell.id} className="contents">
                        <dt className="text-muted-foreground">{headerText(cell)}</dt>
                        <dd className="min-w-0 truncate text-right">
                          <FlexRender cell={cell} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              </Card>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

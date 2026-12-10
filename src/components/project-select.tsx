/** Picking a project: a select for forms, and a bar for putting selected rows in one. */
import { FolderKanbanIcon, XIcon } from "lucide-react"
import * as React from "react"
import { useAction } from "@/components/dialogs"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select"
import { assignProjectFn } from "@/functions"
import { useBusiness } from "@/hooks/use-app-info"
import type { ProjectOption } from "@/server/projects"

export function ProjectSelect({
  projects,
  value,
  onChange,
  id,
  className,
  label = "Project",
  emptyLabel = "No project",
}: {
  projects: ReadonlyArray<ProjectOption>
  value: string
  onChange: (value: string) => void
  id?: string
  className?: string
  label?: string
  emptyLabel?: string
}) {
  const active = projects.filter((p) => p.status === "active" || p.id === value)
  const closed = projects.filter((p) => p.status === "closed" && p.id !== value)
  return (
    <NativeSelect
      id={id}
      className={className ?? "w-full"}
      value={value}
      aria-label={id ? undefined : label}
      onChange={(e) => onChange(e.target.value)}
    >
      <NativeSelectOption value="">{emptyLabel}</NativeSelectOption>
      {active.map((p) => (
        <NativeSelectOption key={p.id} value={p.id}>
          {p.name}
          {p.status === "closed" ? " (closed)" : ""}
        </NativeSelectOption>
      ))}
      {closed.length > 0 && (
        <NativeSelectOptGroup label="Closed">
          {closed.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelectOptGroup>
      )}
    </NativeSelect>
  )
}

/**
 * Shown under a list while rows are ticked: puts them in a project (or takes
 * them out of theirs). Invoices and quotes stay as they are otherwise, issued
 * or not; the project is never printed.
 */
export function AssignProjectBar({
  target,
  ids,
  projects,
  onDone,
}: {
  target: "document" | "expense"
  ids: ReadonlyArray<string>
  projects: ReadonlyArray<ProjectOption>
  onDone: () => void
}) {
  const business = useBusiness()
  const { run, busy } = useAction()
  const [projectId, setProjectId] = React.useState("")
  if (!ids.length) return null
  const name = projects.find((p) => p.id === projectId)?.name
  return (
    <div
      role="region"
      aria-label="Selected rows"
      className="sticky bottom-2 z-20 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border bg-background/95 p-2 shadow-lg backdrop-blur sm:bottom-4 sm:flex"
    >
      <span className="flex items-center gap-1.5 px-1 text-sm font-medium sm:mr-auto">
        <FolderKanbanIcon className="size-4 text-muted-foreground" />
        {ids.length} selected
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Clear the selection"
        onClick={onDone}
        className="justify-self-end sm:order-last"
      >
        <XIcon />
      </Button>
      <ProjectSelect
        projects={projects}
        value={projectId}
        onChange={setProjectId}
        label="Project for the selected rows"
        emptyLabel="No project (take out)"
        className="w-full min-w-0 sm:w-64"
      />
      <Button
        disabled={busy}
        onClick={async () => {
          const changed = await run(
            () =>
              assignProjectFn({
                data: { business, target, ids: [...ids], projectId: projectId || null },
              }),
            name ? `Put in ${name}` : "Taken out of their project"
          )
          if (changed !== undefined) onDone()
        }}
      >
        {projectId ? "Assign" : "Take out"}
      </Button>
    </div>
  )
}

export interface Selection {
  selected: ReadonlySet<string>
  /** The rows on the page, for "select all". */
  ids: ReadonlyArray<string>
  toggle: (id: string, on: boolean) => void
  setAll: (on: boolean) => void
  clear: () => void
}

const NONE: ReadonlySet<string> = new Set()

/** Which rows of the page are ticked, by id. Cleared when the rows change. */
export function useSelection(ids: ReadonlyArray<string>): Selection {
  const key = ids.join(",")
  // A selection belongs to one set of rows; new rows (another page, a filter) start empty.
  const [state, setState] = React.useState<{ key: string; selected: ReadonlySet<string> }>({
    key,
    selected: new Set(),
  })
  const selected = state.key === key ? state.selected : NONE
  const toggle = React.useCallback(
    (id: string, on: boolean) => {
      setState((s) => {
        const next = new Set(s.key === key ? s.selected : [])
        if (on) next.add(id)
        else next.delete(id)
        return { key, selected: next }
      })
    },
    [key]
  )
  const setAll = React.useCallback(
    (on: boolean) =>
      setState({ key, selected: on ? new Set(key ? key.split(",") : []) : new Set() }),
    [key]
  )
  const clear = React.useCallback(() => setState({ key, selected: new Set() }), [key])
  return { selected, ids, toggle, setAll, clear }
}

/** Lets a table's tick column reach the page's selection. */
export const SelectionContext = React.createContext<Selection | null>(null)

/** The tick box of one row; nothing when the page has no selection. */
export function SelectCell({ id, label }: { id: string; label: string }) {
  const selection = React.useContext(SelectionContext)
  if (!selection) return null
  return (
    <div className="flex items-center">
      <Checkbox
        checked={selection.selected.has(id)}
        onCheckedChange={(on) => selection.toggle(id, on === true)}
        aria-label={`Select ${label}`}
      />
    </div>
  )
}

/** The header's tick box: all rows on the page, or none. */
export function SelectAllHeader() {
  const selection = React.useContext(SelectionContext)
  if (!selection) return null
  const all = selection.ids.length > 0 && selection.selected.size === selection.ids.length
  return (
    <Checkbox
      checked={all}
      indeterminate={selection.selected.size > 0 && !all}
      onCheckedChange={(on) => selection.setAll(on === true)}
      aria-label="Select all on this page"
    />
  )
}

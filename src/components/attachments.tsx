/**
 * Files kept with a record: an Attachments card for documents, expenses and
 * customers, the same list in a dialog for a payment, and the picker the
 * payment and expense dialogs use to attach a photo as they save.
 */
import { useRouter } from "@tanstack/react-router"
import {
  CameraIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/dialogs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { deleteAttachmentFn, listAttachmentsFn, updateAttachmentFn } from "@/functions"
import { useBusiness, useCan } from "@/hooks/use-app-info"
import { useTimeZone } from "@/hooks/use-time-zone"
import { formatDateTime } from "@/lib/time"
import type { Attachment, AttachmentEntity } from "@/server/attachments"

/** What the file pickers offer; the server sniffs the bytes whatever is picked. */
export const ATTACHMENT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf"
export const MAX_ATTACHMENT_MB = 20

export async function uploadAttachment(
  business: string,
  entityType: AttachmentEntity,
  entityId: string,
  file: File,
  options: { note?: string; inShare?: boolean; inEmail?: boolean } = {}
): Promise<Attachment> {
  if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024)
    throw new Error(`${file.name} is over ${MAX_ATTACHMENT_MB} MB.`)
  const body = new FormData()
  body.append("file", file)
  if (options.note) body.append("note", options.note)
  if (options.inShare) body.append("inShare", "1")
  if (options.inEmail) body.append("inEmail", "1")
  const response = await fetch(`/b/${business}/_attachments/${entityType}/${entityId}`, {
    method: "POST",
    body,
  })
  const data = (await response.json().catch(() => null)) as {
    attachment?: Attachment
    error?: { message?: string }
  } | null
  if (!response.ok || !data?.attachment)
    throw new Error(data?.error?.message ?? `${file.name} could not be uploaded.`)
  return data.attachment
}

function formatSize(bytes: number): string {
  if (!bytes) return ""
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const isImage = (a: Pick<Attachment, "mime">) => a.mime.startsWith("image/")

/** Camera and file buttons; `onFiles` gets what was picked. */
export function AttachButtons({
  id,
  onFiles,
  disabled,
  size = "default",
  cameraLabel = "Take photo",
  fileLabel = "Add file",
}: {
  id: string
  onFiles: (files: Array<File>) => void
  disabled?: boolean
  size?: "default" | "sm"
  cameraLabel?: string
  fileLabel?: string
}) {
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ""
    if (files.length) onFiles(files)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size={size}
        disabled={disabled}
        nativeButton={false}
        render={<label htmlFor={`${id}-camera`} />}
      >
        <CameraIcon />
        {cameraLabel}
      </Button>
      <Button
        variant="outline"
        size={size}
        disabled={disabled}
        nativeButton={false}
        render={<label htmlFor={`${id}-file`} />}
      >
        <PlusIcon />
        {fileLabel}
      </Button>
      <input
        id={`${id}-camera`}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={disabled}
        onChange={pick}
      />
      <input
        id={`${id}-file`}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        className="sr-only"
        disabled={disabled}
        onChange={pick}
      />
    </div>
  )
}

/** Files picked in a form before its record exists, shown as removable chips. */
export function PendingFiles({
  files,
  onRemove,
}: {
  files: ReadonlyArray<File>
  onRemove: (index: number) => void
}) {
  if (!files.length) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {files.map((f, i) => (
        <li
          key={`${f.name}-${i}`}
          className="flex min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-sm"
        >
          {f.type.startsWith("image/") ? (
            <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate">{f.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{formatSize(f.size)}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Don't attach ${f.name}`}
            onClick={() => onRemove(i)}
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Loads a record's attachments and keeps them fresh after each change. */
function useAttachments(entityType: AttachmentEntity, entityId: string) {
  const business = useBusiness()
  const router = useRouter()
  const [items, setItems] = React.useState<Array<Attachment> | null>(null)
  const [busy, setBusy] = React.useState(false)

  const fetchItems = React.useCallback(
    () =>
      listAttachmentsFn({ data: { business, entityType, entityId } }).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "The attachments could not be loaded.")
        return []
      }),
    [business, entityType, entityId]
  )

  const load = React.useCallback(async () => setItems(await fetchItems()), [fetchItems])

  React.useEffect(() => {
    let live = true
    void fetchItems().then((list) => {
      if (live) setItems(list)
    })
    return () => {
      live = false
    }
  }, [fetchItems])

  const act = React.useCallback(
    async (work: () => Promise<unknown>, success?: string) => {
      setBusy(true)
      try {
        await work()
        if (success) toast.success(success)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Something went wrong.")
      } finally {
        await load()
        // Counts on the page (payments, expenses) follow.
        await router.invalidate()
        setBusy(false)
      }
    },
    [load, router]
  )

  const upload = (files: Array<File>) =>
    act(
      async () => {
        for (const file of files) await uploadAttachment(business, entityType, entityId, file)
      },
      files.length === 1 ? "File attached" : `${files.length} files attached`
    )

  return { items, busy, act, upload }
}

/** The list itself: a thumbnail, name and details per file, and its menu. */
function AttachmentList({
  entityType,
  items,
  busy,
  act,
}: {
  entityType: AttachmentEntity
  items: Array<Attachment> | null
  busy: boolean
  act: (work: () => Promise<unknown>, success?: string) => Promise<void>
}) {
  const business = useBusiness()
  const timeZone = useTimeZone()
  const canWrite = useCan("attachments.write")
  const canDelete = useCan("delete")
  const [viewing, setViewing] = React.useState<Attachment | null>(null)
  const [removing, setRemoving] = React.useState<Attachment | null>(null)
  const shareable = entityType === "document"
  const href = (a: Attachment) => `/b/${business}/_attachment/${a.id}`

  if (!items) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading attachments">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }
  if (!items.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No files yet. Photos or PDFs, up to {MAX_ATTACHMENT_MB} MB each.
      </p>
    )
  }

  return (
    <>
      <ul className="flex flex-col gap-2">
        {items.map((a) => (
          <li key={a.id} className="flex min-w-0 items-center gap-3">
            {isImage(a) ? (
              <button
                type="button"
                className="size-12 shrink-0 overflow-hidden rounded-md border bg-muted"
                onClick={() => setViewing(a)}
                aria-label={`View ${a.filename}`}
              >
                <img
                  src={href(a)}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover"
                  onError={(e) => {
                    // HEIC shows only in Safari; elsewhere the tile keeps its icon look.
                    e.currentTarget.style.display = "none"
                  }}
                />
              </button>
            ) : (
              <a
                href={href(a)}
                target="_blank"
                rel="noreferrer"
                className="flex size-12 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground"
                aria-label={`Open ${a.filename}`}
              >
                <FileTextIcon className="size-5" />
              </a>
            )}
            <div className="min-w-0 flex-1">
              {isImage(a) ? (
                <button
                  type="button"
                  className="block max-w-full truncate text-left text-sm font-medium underline-offset-4 hover:underline"
                  onClick={() => setViewing(a)}
                >
                  {a.filename}
                </button>
              ) : (
                <a
                  href={href(a)}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-sm font-medium underline-offset-4 hover:underline"
                >
                  {a.filename}
                </a>
              )}
              <div className="truncate text-xs text-muted-foreground">
                {[formatSize(a.size), formatDateTime(a.uploadedAt, timeZone), a.uploadedBy]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {(a.note || a.inShare || a.inEmail) && (
                <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1">
                  {a.inShare && <Badge variant="secondary">On public link</Badge>}
                  {a.inEmail && <Badge variant="secondary">Emailed</Badge>}
                  {a.note && (
                    <span className="truncate text-xs text-muted-foreground">{a.note}</span>
                  )}
                </div>
              )}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Actions for ${a.filename}`}
                    disabled={busy}
                  />
                }
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuItem render={<a href={href(a)} target="_blank" rel="noreferrer" />}>
                    <ExternalLinkIcon />
                    Open
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<a href={`${href(a)}?download`} />}>
                    <DownloadIcon />
                    Download
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {shareable && canWrite && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuCheckboxItem
                        checked={a.inShare}
                        onCheckedChange={(checked) =>
                          void act(
                            () =>
                              updateAttachmentFn({
                                data: { business, id: a.id, inShare: checked },
                              }),
                            checked ? "Shown on the public link" : "Removed from the public link"
                          )
                        }
                      >
                        Show on public link
                      </DropdownMenuCheckboxItem>
                      <DropdownMenuCheckboxItem
                        checked={a.inEmail}
                        onCheckedChange={(checked) =>
                          void act(
                            () =>
                              updateAttachmentFn({
                                data: { business, id: a.id, inEmail: checked },
                              }),
                            checked ? "Will go with emails" : "Won't go with emails"
                          )
                        }
                      >
                        Include in email
                      </DropdownMenuCheckboxItem>
                    </DropdownMenuGroup>
                  </>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setRemoving(a)}>
                      <Trash2Icon />
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>

      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-h-[92svh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">{viewing?.filename}</DialogTitle>
            <DialogDescription>
              {viewing
                ? [
                    formatSize(viewing.size),
                    formatDateTime(viewing.uploadedAt, timeZone),
                    viewing.uploadedBy,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : ""}
            </DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="flex min-h-0 items-center justify-center overflow-auto rounded-md bg-muted">
              <img
                src={href(viewing)}
                alt={viewing.note || viewing.filename}
                className="max-h-[70svh] w-auto max-w-full object-contain"
              />
            </div>
          )}
          {viewing && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {viewing.note && (
                <p className="mr-auto min-w-0 text-sm text-muted-foreground">{viewing.note}</p>
              )}
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={href(viewing)} target="_blank" rel="noreferrer" />}
              >
                <ExternalLinkIcon />
                Full size
              </Button>
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={`${href(viewing)}?download`} />}
              >
                <DownloadIcon />
                Download
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Delete ${removing?.filename ?? "this file"}?`}
        description="The file is removed for good. The audit log keeps a note that it existed."
        confirm="Delete"
        destructive
        onConfirm={() =>
          removing
            ? act(() => deleteAttachmentFn({ data: { business, id: removing.id } }), "File deleted")
            : undefined
        }
      />
    </>
  )
}

/** The Attachments card on a document, expense or customer page. */
export function AttachmentsCard({
  entityType,
  entityId,
  description,
}: {
  entityType: AttachmentEntity
  entityId: string
  description?: string
}) {
  const canWrite = useCan("attachments.write")
  const { items, busy, act, upload } = useAttachments(entityType, entityId)
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PaperclipIcon className="size-4 text-muted-foreground" />
          Attachments
          {items && items.length > 0 && <Badge variant="secondary">{items.length}</Badge>}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {canWrite && (
          <CardAction>
            <AttachButtons
              id={`att-${entityType}-${entityId}`}
              size="sm"
              cameraLabel="Photo"
              fileLabel="File"
              disabled={busy}
              onFiles={(files) => void upload(files)}
            />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <AttachmentList entityType={entityType} items={items} busy={busy} act={act} />
      </CardContent>
    </Card>
  )
}

/** A record's attachments without a card around them: for dialogs. */
export function AttachmentsPanel({
  entityType,
  entityId,
  cameraLabel,
  fileLabel,
}: {
  entityType: AttachmentEntity
  entityId: string
  cameraLabel?: string
  fileLabel?: string
}) {
  const canWrite = useCan("attachments.write")
  const { items, busy, act, upload } = useAttachments(entityType, entityId)
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AttachmentList entityType={entityType} items={items} busy={busy} act={act} />
      {canWrite && (
        <AttachButtons
          id={`att-${entityType}-${entityId}`}
          cameraLabel={cameraLabel}
          fileLabel={fileLabel}
          disabled={busy}
          onFiles={(files) => void upload(files)}
        />
      )}
    </div>
  )
}

/** A payment's files (cheque photos, transfer slips) in a dialog. */
export function PaymentAttachmentsDialog({
  payment,
  onOpenChange,
}: {
  payment: { id: string; label: string } | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={payment !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Payment attachments</DialogTitle>
          <DialogDescription>{payment?.label}</DialogDescription>
        </DialogHeader>
        {payment && (
          <AttachmentsPanel
            entityType="payment"
            entityId={payment.id}
            cameraLabel="Photo of cheque or slip"
            fileLabel="Add file"
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A paperclip with the count, opening a payment's attachments. */
export function PaymentAttachmentsButton({
  count,
  onClick,
  label,
}: {
  count: number
  onClick: () => void
  label: string
}) {
  return (
    <Button
      variant="ghost"
      size={count ? "sm" : "icon-sm"}
      aria-label={`${count ? `${count} attachments` : "Attach files"}: ${label}`}
      onClick={onClick}
      className={count ? undefined : "text-muted-foreground"}
    >
      <PaperclipIcon />
      {count > 0 && count}
    </Button>
  )
}

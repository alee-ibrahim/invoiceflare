import { toast } from "sonner"

/**
 * After a change to who may sign in, the server returns how the Cloudflare
 * Access sync went. The change itself is saved either way; a failed sync is
 * worth a warning, since Access no longer matches the members.
 */
export function warnIfAccessFailed(result: unknown): void {
  if (typeof result !== "object" || result === null || !("access" in result)) return
  const access = (result as { access: { status?: string; error?: string } }).access
  if (access.status !== "failed") return
  toast.warning("Saved, but Cloudflare Access was not updated", {
    description: `${access.error ?? "The sync failed."} Retry from a business's Members page; the daily run retries too.`,
  })
}

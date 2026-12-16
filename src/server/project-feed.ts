/**
 * A project's figures for another Worker on the same Cloudflare account, over a
 * service binding (the `ProjectFeed` entrypoint in src/server.ts). It is how a
 * separate dashboard, such as a team's balance page, shows a project without an
 * API token and without its own copy of the maths.
 *
 * A service binding is not reachable from the internet: only Workers that the
 * account's owners bind to this one can call it. Even so, it serves only the
 * projects listed in the SHARED_PROJECTS setting (project ids, comma-separated),
 * and nothing else of any business.
 */
import { notFound } from "./errors"
import { getProject } from "./projects"
import type { ProjectDetail } from "./projects"
import { setting } from "./settings"
import type { SettingsEnv } from "./settings"

export interface ProjectFeed {
  businessName: string
  /** When the figures were read (ISO 8601). */
  generatedAt: string
  /** Every amount in it is in MVR minor units (laari), as in the app. */
  project: ProjectDetail
}

/** The project ids the SHARED_PROJECTS setting lists. */
export function sharedProjects(env: SettingsEnv): Set<string> {
  return new Set(
    setting(env, "SHARED_PROJECTS")
      .split(/[\s,]+/)
      .filter(Boolean)
  )
}

/** A shared project, all dates, with its figures; refused unless SHARED_PROJECTS lists it. */
export async function projectFeed(
  db: D1Database,
  env: SettingsEnv,
  projectId: string
): Promise<ProjectFeed> {
  if (!sharedProjects(env).has(projectId)) throw notFound("That project")
  const row = await db
    .prepare(
      `SELECT p.business_id, b.name FROM projects p JOIN businesses b ON b.id = p.business_id
       WHERE p.id = ? AND b.archived_at IS NULL`
    )
    .bind(projectId)
    .first<{ business_id: string; name: string }>()
  if (!row) throw notFound("That project")
  const project = await getProject({ db, bid: row.business_id }, projectId, {}, true)
  return { businessName: row.name, generatedAt: new Date().toISOString(), project }
}

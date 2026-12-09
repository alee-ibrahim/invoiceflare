import { useLoaderData, useParams } from "@tanstack/react-router"
import type { Permission } from "@/lib/roles"

/** The signed-in person, their role and permissions in this business, and its defaults. */
export function useAppInfo() {
  return useLoaderData({ from: "/b/$business" })
}

/** Whether the signed-in person may do something here. The server checks again regardless. */
export function useCan(permission: Permission): boolean {
  return useAppInfo().permissions[permission]
}

/** The business in the URL: every server function call names it. */
export function useBusiness(): string {
  return useParams({ from: "/b/$business" }).business
}

/** Who is signed in, and their businesses (the root loader). */
export function useMe() {
  return useLoaderData({ from: "__root__" })
}

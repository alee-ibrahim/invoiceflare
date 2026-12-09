import { useLoaderData } from "@tanstack/react-router"
import type { Permission } from "@/lib/roles"

/** The signed-in person, their role and permissions, and the business's defaults. */
export function useAppInfo() {
  return useLoaderData({ from: "__root__" })
}

/** Whether the signed-in person may do something. The server checks again regardless. */
export function useCan(permission: Permission): boolean {
  return useAppInfo().permissions[permission]
}

/**
 * The business in the header. With one business it is just its name; with
 * more, a menu to switch, and for admins a link to manage them all.
 */
import { Link } from "@tanstack/react-router"
import { Building2Icon, CheckIcon, ChevronsUpDownIcon, SettingsIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAppInfo, useMe } from "@/hooks/use-app-info"
import { ROLE_LABELS } from "@/lib/roles"

export function BusinessSwitcher() {
  const info = useAppInfo()
  const me = useMe()
  const name = info.business.name || info.business.slug
  if (me.businesses.length <= 1 && !me.isAdmin) {
    return <span className="min-w-0 truncate text-sm font-medium">{name}</span>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="sm" className="min-w-0 gap-1.5 px-2 font-medium" />}
      >
        <span className="truncate">{name}</span>
        <ChevronsUpDownIcon className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Businesses</DropdownMenuLabel>
          {me.businesses.map((b) => (
            <DropdownMenuItem
              key={b.id}
              render={<Link to="/b/$business" params={{ business: b.slug }} />}
            >
              <Building2Icon />
              <span className="min-w-0 flex-1 truncate">{b.name || b.slug}</span>
              <span className="text-xs text-muted-foreground">{ROLE_LABELS[b.role]}</span>
              {b.slug === info.business.slug && <CheckIcon />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {me.isAdmin && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link to="/businesses" />}>
              <SettingsIcon />
              Manage businesses
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

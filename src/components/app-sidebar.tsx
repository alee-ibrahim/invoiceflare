import { Link, useRouterState } from "@tanstack/react-router"
import {
  BanknoteIcon,
  BarChart3Icon,
  FileInputIcon,
  FileMinusIcon,
  FileTextIcon,
  HistoryIcon,
  LandmarkIcon,
  LayoutDashboardIcon,
  ReceiptIcon,
  RepeatIcon,
  ScrollTextIcon,
  SettingsIcon,
  UsersIcon,
  UsersRoundIcon,
  ZapIcon,
} from "lucide-react"
import type * as React from "react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { useAppInfo } from "@/hooks/use-app-info"
import type { Permission } from "@/lib/roles"
import { ROLE_LABELS } from "@/lib/roles"

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType
  permission: Permission
  exact?: boolean
}

const NAV: Array<{ label: string; items: Array<NavItem> }> = [
  {
    label: "Overview",
    items: [
      {
        to: "/",
        label: "Dashboard",
        icon: LayoutDashboardIcon,
        permission: "app.read",
        exact: true,
      },
    ],
  },
  {
    label: "Sales",
    items: [
      { to: "/invoices", label: "Invoices", icon: FileTextIcon, permission: "app.read" },
      { to: "/quotes", label: "Quotes", icon: ScrollTextIcon, permission: "app.read" },
      { to: "/credit-notes", label: "Credit notes", icon: FileMinusIcon, permission: "app.read" },
      { to: "/payments", label: "Payments", icon: BanknoteIcon, permission: "app.read" },
      { to: "/customers", label: "Customers", icon: UsersRoundIcon, permission: "app.read" },
    ],
  },
  {
    label: "Spending",
    items: [
      { to: "/expenses", label: "Expenses", icon: ReceiptIcon, permission: "app.read" },
      { to: "/recurring", label: "Recurring", icon: RepeatIcon, permission: "app.read" },
    ],
  },
  {
    label: "Tax and reports",
    items: [
      { to: "/mira", label: "MIRA GST", icon: LandmarkIcon, permission: "reports.read" },
      { to: "/reports", label: "Reports", icon: BarChart3Icon, permission: "reports.read" },
    ],
  },
  {
    label: "Admin",
    items: [
      { to: "/import", label: "Import", icon: FileInputIcon, permission: "import.run" },
      { to: "/settings", label: "Settings", icon: SettingsIcon, permission: "settings.write" },
      { to: "/users", label: "Users", icon: UsersIcon, permission: "users.manage" },
      { to: "/audit", label: "Audit log", icon: HistoryIcon, permission: "audit.read" },
    ],
  },
]

export function AppSidebar() {
  const info = useAppInfo()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { setOpenMobile } = useSidebar()
  const active = (item: NavItem) =>
    item.exact ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={<Link to="/" onClick={() => setOpenMobile(false)} />}
              tooltip="invoiceflare"
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <ZapIcon className="size-4" />
              </div>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">
                  {info.business.name || "invoiceflare"}
                </span>
                <span className="truncate text-xs text-muted-foreground">invoiceflare</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV.map((group) => {
          const items = group.items.filter((i) => info.permissions[i.permission])
          if (!items.length) return null
          return (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {items.map((item) => (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        isActive={active(item)}
                        tooltip={item.label}
                        render={<Link to={item.to} onClick={() => setOpenMobile(false)} />}
                      >
                        <item.icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )
        })}
      </SidebarContent>
      <SidebarFooter>
        <div className="grid min-w-0 px-2 py-1 text-xs leading-tight group-data-[collapsible=icon]:hidden">
          <span className="truncate font-medium">{info.user}</span>
          <span className="text-muted-foreground">{ROLE_LABELS[info.role]}</span>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

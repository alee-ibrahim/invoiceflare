import { Link, useRouterState } from "@tanstack/react-router"
import {
  BanknoteIcon,
  BarChart3Icon,
  FileInputIcon,
  FileMinusIcon,
  FileTextIcon,
  FolderKanbanIcon,
  HistoryIcon,
  LandmarkIcon,
  LayoutDashboardIcon,
  PackageIcon,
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
import { useAppInfo, useGst } from "@/hooks/use-app-info"
import type { Permission } from "@/lib/roles"
import { LEVEL_LABELS } from "@/lib/roles"

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType
  permission: Permission
  exact?: boolean
}

/** Without GST registration the MIRA page is only the income tax summary, and is named so. */
const navFor = (gst: boolean): Array<{ label: string; items: Array<NavItem> }> => [
  {
    label: "Overview",
    items: [
      {
        to: "/b/$business",
        label: "Dashboard",
        icon: LayoutDashboardIcon,
        permission: "records.read",
        exact: true,
      },
      {
        to: "/b/$business/projects",
        label: "Projects",
        icon: FolderKanbanIcon,
        permission: "records.read",
      },
    ],
  },
  {
    label: "Sales",
    items: [
      {
        to: "/b/$business/invoices",
        label: "Invoices",
        icon: FileTextIcon,
        permission: "records.read",
      },
      {
        to: "/b/$business/quotes",
        label: "Quotes",
        icon: ScrollTextIcon,
        permission: "quotes.read",
      },
      {
        to: "/b/$business/credit-notes",
        label: "Credit notes",
        icon: FileMinusIcon,
        permission: "records.read",
      },
      {
        to: "/b/$business/payments",
        label: "Payments",
        icon: BanknoteIcon,
        permission: "records.read",
      },
      {
        to: "/b/$business/customers",
        label: "Customers",
        icon: UsersRoundIcon,
        permission: "records.read",
      },
      {
        to: "/b/$business/products",
        label: "Products",
        icon: PackageIcon,
        permission: "records.read",
      },
    ],
  },
  {
    label: "Spending",
    items: [
      {
        to: "/b/$business/expenses",
        label: "Expenses",
        icon: ReceiptIcon,
        permission: "records.read",
      },
      {
        to: "/b/$business/recurring",
        label: "Recurring",
        icon: RepeatIcon,
        permission: "records.read",
      },
    ],
  },
  {
    label: gst ? "Tax and reports" : "Reports",
    items: [
      {
        to: "/b/$business/mira",
        label: gst ? "MIRA GST" : "Income tax",
        icon: LandmarkIcon,
        permission: "reports.read",
      },
      {
        to: "/b/$business/reports",
        label: "Reports",
        icon: BarChart3Icon,
        permission: "reports.read",
      },
    ],
  },
  {
    label: "Admin",
    items: [
      { to: "/b/$business/import", label: "Import", icon: FileInputIcon, permission: "import.run" },
      {
        to: "/b/$business/settings",
        label: "Settings",
        icon: SettingsIcon,
        permission: "settings.write",
      },
      { to: "/b/$business/users", label: "Members", icon: UsersIcon, permission: "users.manage" },
      { to: "/b/$business/audit", label: "Audit log", icon: HistoryIcon, permission: "audit.read" },
    ],
  },
]

export function AppSidebar() {
  const info = useAppInfo()
  const gst = useGst()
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
              render={
                <Link from="/b/$business" to="/b/$business" onClick={() => setOpenMobile(false)} />
              }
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
        {navFor(gst).map((group) => {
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
                        render={
                          <Link
                            from="/b/$business"
                            to={item.to}
                            onClick={() => setOpenMobile(false)}
                          />
                        }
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
          <span className="text-muted-foreground">{LEVEL_LABELS[info.level]}</span>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

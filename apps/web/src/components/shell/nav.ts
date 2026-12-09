/** Navigation entries built on the server from the member's permissions (DESIGN_SYSTEM §7.4). */
export type NavIcon =
  | "home"
  | "approvals"
  | "notifications"
  | "members"
  | "roles"
  | "audit"
  | "access"
  | "billing"
  | "export"
  | "support"
  | "tenants"
  | "plans"
  | "invoices"
  | "settings"
  | "staff"
  | "activity"
  | "organization"
  | "orgChart"
  | "employees"
  | "documents"
  | "me";
export type NavItem = { href: string; label: string; icon: NavIcon; count?: number; exact?: boolean };

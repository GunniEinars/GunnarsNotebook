import {
  LayoutDashboard,
  FolderKanban,
  CheckSquare,
  Calendar,
  StickyNote,
  BookOpen,
  Package,
  ClipboardList,
  DollarSign,
  Shield,
  FileCheck,
  Gavel,
  GitMerge,
  Mail,
  Users,
  UsersRound,
  BarChart3,
  Zap,
  Workflow,
  Activity,
  Brain,
  Terminal,
  Settings,
  type LucideIcon,
} from 'lucide-react';

/**
 * Nav grouping:
 *   'primary'   — core daily registers/surfaces, shown inline on the desktop rail
 *   'secondary' — long-tail tools, tucked into the desktop "More" dropdown
 *   'pinned'    — always visible on the desktop rail, pinned to the far end (Settings)
 * The mobile hamburger drawer renders ALL items flat regardless of group.
 */
export type NavGroup = 'primary' | 'secondary' | 'pinned';

export interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
  group: NavGroup;
}

/**
 * Single source of truth for primary navigation.
 *
 * Shared by BOTH the desktop `Header` (icon rail + "More" menu) and the mobile
 * `Layout` (hamburger drawer). Keeping ONE list here prevents the two navs from
 * drifting: before this was extracted, the desktop nav was missing Submittals /
 * Automations / Activity / Memory / AOG and the mobile nav was missing Procurement /
 * Contacts — so several built, routed pages were unreachable on one platform.
 *
 * INVARIANT: every `href` here MUST have a matching <Route> in App.tsx, and every
 * user-navigable <Route> in App.tsx should appear here (except detail/child routes
 * like `/projects/:id` and the `*` catch-all).
 */
export const NAV_ITEMS: NavItem[] = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard, group: 'primary' },
  { name: 'Projects', href: '/projects', icon: FolderKanban, group: 'primary' },
  { name: 'Tasks', href: '/tasks', icon: CheckSquare, group: 'primary' },
  { name: 'Calendar', href: '/calendar', icon: Calendar, group: 'primary' },
  { name: 'Notes', href: '/notes', icon: StickyNote, group: 'primary' },
  { name: 'Notebook', href: '/notebook', icon: BookOpen, group: 'primary' },
  { name: 'Transmittals', href: '/transmittals', icon: Package, group: 'primary' },
  { name: 'RFI Log', href: '/rfis', icon: ClipboardList, group: 'primary' },
  { name: 'Change Orders', href: '/change-orders', icon: DollarSign, group: 'primary' },
  { name: 'Risk Register', href: '/risks', icon: Shield, group: 'primary' },
  { name: 'Emails', href: '/emails', icon: Mail, group: 'primary' },
  { name: 'Procurement', href: '/procurement', icon: Gavel, group: 'primary' },
  { name: 'Samræming', href: '/coordination', icon: GitMerge, group: 'primary' },
  // Long-tail tools → desktop "More" dropdown (still first-class on mobile)
  { name: 'Submittals', href: '/submittals', icon: FileCheck, group: 'secondary' },
  { name: 'Contacts', href: '/contacts', icon: Users, group: 'secondary' },
  { name: 'Team', href: '/team', icon: UsersRound, group: 'secondary' },
  { name: 'Capacity', href: '/capacity', icon: BarChart3, group: 'secondary' },
  { name: 'Catch-Up', href: '/catchup', icon: Zap, group: 'secondary' },
  { name: 'Automations', href: '/playbooks', icon: Workflow, group: 'secondary' },
  { name: 'Activity', href: '/activity', icon: Activity, group: 'secondary' },
  { name: 'Memory', href: '/memory', icon: Brain, group: 'secondary' },
  { name: 'AOG Assistant', href: '/aog', icon: Terminal, group: 'secondary' },
  // Pinned to the far end of the desktop rail
  { name: 'Settings', href: '/settings', icon: Settings, group: 'pinned' },
];

export const PRIMARY_NAV_ITEMS = NAV_ITEMS.filter((i) => i.group === 'primary');
export const SECONDARY_NAV_ITEMS = NAV_ITEMS.filter((i) => i.group === 'secondary');
export const PINNED_NAV_ITEMS = NAV_ITEMS.filter((i) => i.group === 'pinned');

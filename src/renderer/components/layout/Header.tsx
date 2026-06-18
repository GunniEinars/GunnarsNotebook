import {
  Bot,
  LayoutDashboard,
  FolderKanban,
  CheckSquare,
  Calendar,
  StickyNote,
  BookOpen,
  Settings,
  Zap,
  Package,
  ClipboardList,
  DollarSign,
  Shield,
  Mail,
  Users,
  BarChart3,
  Gavel,
} from 'lucide-react';
import { Button } from '../ui/button';
import { NavLink } from 'react-router-dom';
import { cn } from '@/shared/utils/cn';
import { AiActionsPanel } from '../ai/AiActionsPanel';
import { AiStatusDots } from '../ai/AiStatusDots';

const navigation = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard },
  { name: 'Projects', href: '/projects', icon: FolderKanban },
  { name: 'Tasks', href: '/tasks', icon: CheckSquare },
  { name: 'Calendar', href: '/calendar', icon: Calendar },
  { name: 'Notes', href: '/notes', icon: StickyNote },
  { name: 'Notebook', href: '/notebook', icon: BookOpen },
  { name: 'Transmittals', href: '/transmittals', icon: Package },
  { name: 'RFI Log', href: '/rfis', icon: ClipboardList },
  { name: 'Change Orders', href: '/change-orders', icon: DollarSign },
  { name: 'Risk Register', href: '/risks', icon: Shield },
  { name: 'Procurement', href: '/procurement', icon: Gavel },
  { name: 'Emails', href: '/emails', icon: Mail },
  { name: 'Contacts', href: '/contacts', icon: Users },
  { name: 'Capacity', href: '/capacity', icon: BarChart3 },
  { name: 'Catch-Up', href: '/catchup', icon: Zap },
  { name: 'Settings', href: '/settings', icon: Settings },
];

export function Header({
  onToggleChat,
  isChatOpen,
  children,
}: {
  onToggleChat?: () => void;
  isChatOpen?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex h-16 items-center justify-between border-b bg-card/95 backdrop-blur-sm px-6 drag-region shrink-0">
      <nav aria-label="Main navigation" className="border-transparent">
        <ul role="list" className="flex items-center gap-2 border-transparent">
          {navigation.map((item) => (
            <li key={item.name}>
              <NavLink
                to={item.href}
                title={item.name}
                aria-label={item.name}
                className={({ isActive }) =>
                  isActive
                    ? 'inline-flex items-center justify-center p-2 rounded bg-primary text-white outline-none focus:outline-none focus-visible:outline-none'
                    : 'inline-flex items-center justify-center p-2 text-gray-400 hover:text-gray-200 outline-none focus:outline-none focus-visible:outline-none'
                }
              >
                <item.icon className="h-5 w-5" aria-hidden="true" />
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex-1 flex justify-center no-drag-region border-transparent">{children}</div>

      <div className="flex items-center gap-3 no-drag-region border-transparent">
        {/* AI Connection Status */}
        <AiStatusDots />

        {/* AI Actions Panel */}
        <AiActionsPanel />

        {/* AI Assistant Button */}
        <Button
          variant={isChatOpen ? 'default' : 'outline'}
          size="sm"
          onClick={onToggleChat}
          aria-expanded={isChatOpen}
          aria-controls="ai-assistant-panel"
          aria-label={isChatOpen ? 'Close AI Assistant panel' : 'Open AI Assistant panel'}
          className={cn(
            'transition-all duration-200',
            isChatOpen
              ? 'bg-primary text-primary-foreground'
              : 'border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50'
          )}
        >
          <Bot className="mr-2 h-4 w-4" aria-hidden="true" />
          {isChatOpen ? 'Close AI' : 'AI Assistant'}
        </Button>

        {/* User Menu */}
        <div
          role="img"
          aria-label="User avatar for Gunnar"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-[10px] font-bold text-primary-foreground shadow-sm uppercase tracking-tighter overflow-hidden"
        >
          Gunnar
        </div>
      </div>
    </header>
  );
}

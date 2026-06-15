import { ReactNode, useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Header } from './Header';
import {
  X,
  Bot,
  Menu,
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
  Workflow,
  Activity,
  Brain,
  Mail,
  Terminal,
  FileCheck,
  Users,
} from 'lucide-react';
import { ChatInterface } from '../ai/ChatInterface';
import { Button } from '../ui/button';
import { cn } from '@/shared/utils/cn';
import { NavLink } from 'react-router-dom';
import { useAgentNotifications } from '../../lib/autonomousAgent/useAgentNotifications';

interface LayoutProps {
  children: ReactNode;
}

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
  { name: 'Submittals', href: '/submittals', icon: FileCheck },
  { name: 'Automations', href: '/playbooks', icon: Workflow },
  { name: 'Activity', href: '/activity', icon: Activity },
  { name: 'Memory', href: '/memory', icon: Brain },
  { name: 'Emails', href: '/emails', icon: Mail },
  { name: 'Capacity', href: '/capacity', icon: Users },
  { name: 'Catch-Up', href: '/catchup', icon: Zap },
  { name: 'AOG Assistant', href: '/aog', icon: Terminal },
  { name: 'Settings', href: '/settings', icon: Settings },
];

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    setMatches(media.matches);
    const listener = (e: MediaQueryListEvent) => setMatches(e.matches);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, [query]);
  return matches;
}

export function Layout({ children }: LayoutProps) {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const location = useLocation();

  // Atlas failure/success toasts — mounted here so they fire on every page, not just Dashboard
  useAgentNotifications();
  const isNotebookPage = location.pathname === '/notebook';
  const isMobile = useMediaQuery('(max-width: 768px)');

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  return (
    <div className="relative h-screen overflow-hidden bg-background">
      {/* Mobile menu button */}
      {isMobile && (
        <button
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="fixed top-4 left-4 z-50 p-2 bg-card rounded-lg shadow-md border min-h-[44px] min-w-[44px] flex items-center justify-center"
          aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'}
        >
          {isMobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      )}

      {/* Mobile Navigation Sidebar */}
      {isMobile && (
        <>
          <div
            className={`
              fixed inset-0 z-40 bg-black/50 transition-opacity duration-300
              ${isMobileMenuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}
            `}
            onClick={() => setIsMobileMenuOpen(false)}
          />
          <aside
            className={`
              fixed top-0 left-0 h-full w-64 bg-card border-r shadow-lg z-50
              transform transition-transform duration-300 ease-in-out
              ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}
            `}
          >
            <div className="p-4 pt-16">
              <nav className="flex flex-col gap-1">
                {navigation.map((item) => (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    title={item.name}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-3 p-3 rounded-lg transition-all duration-200 min-h-[44px]',
                        isActive
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:bg-primary/10 hover:text-primary'
                      )
                    }
                  >
                    <item.icon className="h-5 w-5" />
                    <span className="font-medium">{item.name}</span>
                  </NavLink>
                ))}
              </nav>
            </div>
          </aside>
        </>
      )}

      {/* Main Content Area - adds right margin when chat is open */}
      <div
        className={`flex flex-col h-full overflow-hidden transition-[margin] duration-300 ease-in-out ${
          isChatOpen && !isMobile ? 'mr-[400px]' : 'mr-0'
        }`}
      >
        <Header onToggleChat={() => setIsChatOpen(!isChatOpen)} isChatOpen={isChatOpen} />
        <main
          className={`flex-1 ${isNotebookPage ? 'overflow-hidden' : 'overflow-y-auto p-4 md:p-6'}`}
        >
          {children}
        </main>
      </div>

      {/* AI Sidebar Chat - Fixed, slides in from right */}
      <div
        role="complementary"
        aria-label="AI Assistant sidebar"
        className={`
          fixed top-0 right-0 h-full w-[400px] flex flex-col bg-card border-l shadow-lg z-40 transition-transform duration-300 ease-in-out 
          ${isChatOpen ? 'translate-x-0' : 'translate-x-full'}
          ${isMobile ? 'w-full max-w-[400px]' : ''}
        `}
      >
        <div className="flex items-center justify-between p-4 border-b bg-muted/30">
          <h2 className="font-semibold flex items-center gap-2">
            <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
            AI Assistant
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsChatOpen(false)}
            aria-label="Close AI Assistant panel"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex-1 overflow-hidden">
          <ChatInterface />
        </div>
      </div>
    </div>
  );
}

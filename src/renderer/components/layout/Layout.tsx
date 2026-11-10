import { ReactNode, useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Header } from './Header';
import { IsolatedInstanceBanner } from './IsolatedInstanceBanner';
import { X, Bot, Menu } from 'lucide-react';
import { ChatInterface } from '../ai/ChatInterface';
import { Button } from '../ui/button';
import { cn } from '@/shared/utils/cn';
import { NavLink } from 'react-router-dom';
import { useAgentNotifications } from '../../lib/autonomousAgent/useAgentNotifications';
import { NAV_ITEMS, type NavItem } from './navItems';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { useAtlasPanelStore } from '../../store/useAtlasPanelStore';
import { CloudConsentHost } from '../ai/CloudConsentBar';

interface LayoutProps {
  children: ReactNode;
}

// Shared with the desktop Header via navItems.ts — one list, no drift.
const navigation = NAV_ITEMS;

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
  const isChatOpen = useAtlasPanelStore((state) => state.open);
  const toggleChat = useAtlasPanelStore((state) => state.togglePanel);
  const closeChat = useAtlasPanelStore((state) => state.closePanel);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const location = useLocation();
  const { t } = useTranslation(['nav', 'layout']);

  // Opening the Atlas panel is "reading" whatever it posted proactively while closed.
  useEffect(() => {
    if (isChatOpen) useAtlasProactiveStore.getState().markRead();
  }, [isChatOpen]);
  // item.name stays the stable English identifier — smartRouter's navigation-intent
  // matching and Icelandic aliases key off it regardless of display language.
  const navLabel = (item: NavItem) => t(`nav:${item.href}`, item.name);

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
          aria-label={isMobileMenuOpen ? t('layout:closeMenu') : t('layout:openMenu')}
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
                    title={navLabel(item)}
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
                    <span className="font-medium">{navLabel(item)}</span>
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
        <IsolatedInstanceBanner />
        <Header onToggleChat={toggleChat} isChatOpen={isChatOpen} />
        <main
          className={`flex-1 ${isNotebookPage ? 'overflow-hidden' : 'overflow-y-auto p-4 md:p-6'}`}
        >
          {children}
        </main>
      </div>

      {/* AI Sidebar Chat - Fixed, slides in from right */}
      <div
        id="ai-assistant-panel"
        role="complementary"
        aria-label={t('layout:atlasSidebar')}
        className={`
          fixed top-0 right-0 h-full w-[400px] flex flex-col bg-card border-l shadow-lg z-40 transition-transform duration-300 ease-in-out 
          ${isChatOpen ? 'translate-x-0' : 'translate-x-full'}
          ${isMobile ? 'w-full max-w-[400px]' : ''}
        `}
      >
        <div className="flex items-center justify-between p-4 border-b bg-muted/30">
          <h2 className="font-semibold flex items-center gap-2">
            <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
            Atlas
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={closeChat}
            aria-label={t('layout:closeAtlasPanel')}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex-1 overflow-hidden">
          <ChatInterface />
        </div>
      </div>

      {/*
        Phase 3.77 UI deduplication: the duplicate floating bottom-right
        launcher that used to mount here is REMOVED — at the component/render
        level, not hidden. Every row Atlas creates is still recorded through
        `recordAiCreation` into `useAiAuditStore`, and the header's ONE Actions
        control (`AiActionsPanel`) now renders that store's entries with their
        per-item undo, unseen indicator and clear action. There is one launcher.
      */}

      {/*
        The ONE global host for feature-level cloud consent (P1-02). Photo
        analysis, schedule analysis and the other non-chat features reuse the
        established consent prompt but have no chat panel to render it in. This
        host renders only `feature:` requests; chat prompts stay in their own
        surface and are never duplicated here.
      */}
      <CloudConsentHost />
    </div>
  );
}

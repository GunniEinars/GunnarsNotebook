import { Bot, MoreHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { NavLink, useLocation } from 'react-router-dom';
import { cn } from '@/shared/utils/cn';
import { AiActionsPanel } from '../ai/AiActionsPanel';
import { AiStatusDots } from '../ai/AiStatusDots';
import { PresenceToggle } from '../ai/PresenceToggle';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../ui/dropdown-menu';
import { PRIMARY_NAV_ITEMS, SECONDARY_NAV_ITEMS, PINNED_NAV_ITEMS, type NavItem } from './navItems';
import appBrandMark from '../../assets/one-atlas-emblem.png';
import { APP_BRAND_NAME } from '../../lib/branding';

const railLinkClass = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? 'inline-flex items-center justify-center p-2 rounded bg-primary text-white outline-none focus:outline-none focus-visible:outline-none'
    : 'inline-flex items-center justify-center p-2 text-gray-400 hover:text-gray-200 outline-none focus:outline-none focus-visible:outline-none';

export function Header({
  onToggleChat,
  isChatOpen,
  children,
}: {
  onToggleChat?: () => void;
  isChatOpen?: boolean;
  children?: React.ReactNode;
}) {
  const location = useLocation();
  const { t } = useTranslation(['nav', 'layout']);
  const atlasUnreadCount = useAtlasProactiveStore((s) => s.unreadCount);
  // item.name stays the stable English identifier — smartRouter's navigation-intent
  // matching and Icelandic aliases key off it regardless of display language.
  const navLabel = (item: NavItem) => t(`nav:${item.href}`, item.name);
  // Highlight the "More" button when the active route lives inside the dropdown.
  const isSecondaryActive = SECONDARY_NAV_ITEMS.some((i) => location.pathname === i.href);

  return (
    <header className="flex h-16 items-center justify-between border-b bg-card/95 backdrop-blur-sm px-6 drag-region shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <img
          src={appBrandMark}
          alt={APP_BRAND_NAME}
          title={APP_BRAND_NAME}
          draggable={false}
          className="h-9 w-9 shrink-0 select-none object-contain"
        />
        <span className="h-6 w-px shrink-0 bg-border" aria-hidden="true" />
        <nav aria-label={t('layout:mainNavigation')} className="border-transparent min-w-0 overflow-x-auto [&::-webkit-scrollbar]:hidden">
          <ul role="list" className="flex items-center gap-2 border-transparent">
            {PRIMARY_NAV_ITEMS.map((item) => (
              <li key={item.name}>
                <NavLink to={item.href} title={navLabel(item)} aria-label={navLabel(item)} className={railLinkClass}>
                  <item.icon className="h-5 w-5" aria-hidden="true" />
                </NavLink>
              </li>
            ))}

            {/* More — long-tail tools tucked into a dropdown to keep the rail clean */}
            {SECONDARY_NAV_ITEMS.length > 0 && (
              <li>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      title={t('layout:more')}
                      aria-label={t('layout:moreNavigation')}
                      className={cn(
                        'inline-flex items-center justify-center p-2 rounded outline-none focus:outline-none focus-visible:outline-none',
                        isSecondaryActive ? 'bg-primary text-white' : 'text-gray-400 hover:text-gray-200'
                      )}
                    >
                      <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-52">
                    {SECONDARY_NAV_ITEMS.map((item) => (
                      <DropdownMenuItem key={item.name} asChild>
                        <NavLink
                          to={item.href}
                          className={({ isActive }) =>
                            cn('flex items-center gap-2 cursor-pointer', isActive && 'bg-accent text-accent-foreground')
                          }
                        >
                          <item.icon className="h-4 w-4" aria-hidden="true" />
                          <span>{navLabel(item)}</span>
                        </NavLink>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )}

            {/* Pinned (Settings) — always visible at the far end of the rail */}
            {PINNED_NAV_ITEMS.map((item) => (
              <li key={item.name}>
                <NavLink to={item.href} title={navLabel(item)} aria-label={navLabel(item)} className={railLinkClass}>
                  <item.icon className="h-5 w-5" aria-hidden="true" />
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <div className="flex-1 flex justify-center no-drag-region border-transparent">{children}</div>

      <div className="flex items-center gap-3 no-drag-region border-transparent shrink-0">
        {/* AI Connection Status */}
        <AiStatusDots />

        {/* Where Atlas should reach the user — chat, OS toast, or Telegram */}
        <PresenceToggle />

        {/* AI Actions Panel */}
        <AiActionsPanel />

        {/* Atlas panel toggle */}
        <Button
          variant={isChatOpen ? 'default' : 'outline'}
          size="sm"
          onClick={onToggleChat}
          aria-expanded={isChatOpen}
          aria-controls="ai-assistant-panel"
          aria-label={isChatOpen ? t('layout:closeAtlasPanel') : t('layout:openAtlasPanel')}
          className={cn(
            'relative transition-all duration-200',
            isChatOpen
              ? 'bg-primary text-primary-foreground'
              : 'border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50'
          )}
        >
          <Bot className="mr-2 h-4 w-4" aria-hidden="true" />
          {isChatOpen ? t('layout:closeAtlas') : 'Atlas'}
          {!isChatOpen && atlasUnreadCount > 0 && (
            <span
              className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center"
              aria-label={t('layout:unreadAtlasMessages', { n: atlasUnreadCount })}
            >
              {atlasUnreadCount > 9 ? '9+' : atlasUnreadCount}
            </span>
          )}
        </Button>

        {/* User Menu */}
        <div
          role="img"
          aria-label={t('layout:userAvatarAria', { name: 'Gunnar' })}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-[10px] font-bold text-primary-foreground shadow-sm uppercase tracking-tighter overflow-hidden"
        >
          Gunnar
        </div>
      </div>
    </header>
  );
}

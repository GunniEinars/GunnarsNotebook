/**
 * PresenceToggle — header quick-toggle for where Atlas should reach the user.
 *
 * A Settings-page control alone is too slow for the case this exists for:
 * stepping into a meeting. This is the one-click lever — writes straight to
 * the settings store (no draft/save step), and shows the *resolved* state
 * (dot + label) so "Auto" is legible at a glance, not just the raw setting.
 * Mirrors AiActionsPanel's button + portal-dropdown pattern.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, MonitorCheck, DoorOpen, Compass } from 'lucide-react';
import { useAiSettingsStore, type AiSettings } from '../../store/useAiSettingsStore';
import { eventBus } from '../../lib/eventBus';
import { getCurrentPresence } from '../../lib/autonomousAgent/presenceTracking';
import type { ResolvedPresence } from '../../lib/presence';

type PresenceSetting = AiSettings['userPresence'];

const OPTIONS: { value: PresenceSetting; icon: typeof Compass; labelKey: string }[] = [
  { value: 'auto', icon: Compass, labelKey: 'ai:presenceAuto' },
  { value: 'atDesk', icon: MonitorCheck, labelKey: 'ai:presenceAtDesk' },
  { value: 'away', icon: DoorOpen, labelKey: 'ai:presenceAway' },
];

const RESOLVED_DOT: Record<ResolvedPresence, string> = {
  atDesk: 'bg-emerald-500',
  nearby: 'bg-amber-400',
  away: 'bg-slate-400',
};

const RESOLVED_LABEL_KEY: Record<ResolvedPresence, string> = {
  atDesk: 'ai:presenceResolvedAtDesk',
  nearby: 'ai:presenceResolvedNearby',
  away: 'ai:presenceResolvedAway',
};

/** Poll fallback for idle-threshold crossing, which is a clock event, not a signal. */
const POLL_INTERVAL_MS = 30_000;

export function PresenceToggle() {
  const { t } = useTranslation(['ai', 'common']);
  const userPresence = useAiSettingsStore((s) => s.userPresence);
  const updateSettings = useAiSettingsStore((s) => s.updateSettings);

  const [resolved, setResolved] = useState<ResolvedPresence>(() => getCurrentPresence());
  const [expanded, setExpanded] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

  // Recompute on real presence signals, plus a light poll for idle-threshold crossing.
  useEffect(() => {
    const recompute = () => setResolved(getCurrentPresence());
    recompute();
    const offFocus = eventBus.on('app:window_focus_changed', recompute);
    const offActive = eventBus.on('app:user_active', recompute);
    const interval = setInterval(recompute, POLL_INTERVAL_MS);
    return () => {
      offFocus();
      offActive();
      clearInterval(interval);
    };
  }, [userPresence]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (expanded && !buttonRef.current?.contains(target) && !dropdownRef.current?.contains(target)) {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [expanded]);

  useEffect(() => {
    if (expanded && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setDropdownPosition({ top: rect.bottom + 8, left: Math.min(rect.left, window.innerWidth - 220) });
    }
  }, [expanded]);

  const choose = useCallback(
    (value: PresenceSetting) => {
      updateSettings({ userPresence: value });
      setExpanded(false);
    },
    [updateSettings]
  );

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background border border-border hover:bg-muted/50 transition-colors"
        onClick={() => setExpanded((v) => !v)}
        title={t('ai:presenceTooltip')}
      >
        <span className={`h-2 w-2 rounded-full ${RESOLVED_DOT[resolved]}`} aria-hidden="true" />
        <span className="text-xs font-medium whitespace-nowrap hidden sm:inline">{t(RESOLVED_LABEL_KEY[resolved])}</span>
        <ChevronDown className={`w-3 h-3 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>

      {expanded &&
        createPortal(
          <div
            ref={dropdownRef}
            className="fixed w-52 bg-card border border-border rounded-lg shadow-2xl p-1"
            style={{ zIndex: 999999, pointerEvents: 'auto', top: dropdownPosition.top, left: dropdownPosition.left }}
          >
            {OPTIONS.map((option) => {
              const Icon = option.icon;
              const selected = (userPresence || 'auto') === option.value;
              return (
                <button
                  key={option.value}
                  onClick={() => choose(option.value)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-left transition-colors ${
                    selected ? 'bg-primary/10 text-primary font-medium' : 'hover:bg-muted/50'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

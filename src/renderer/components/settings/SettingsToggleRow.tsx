import * as React from 'react';

import { Switch } from '../ui/switch';
import { cn } from '@/shared/utils/cn';

/**
 * One settings row: a label, an optional description, and the shared `Switch`.
 *
 * WHY THIS EXISTS
 *
 * The Settings page had grown its own toggle — five times, in two cards:
 * a bare `<button>` with `bg-primary`/`bg-muted` and a `translate-x-4` thumb.
 * It differed from every `Switch` on the page in track size (h-5 w-9 vs the
 * primitive's h-6 w-11), thumb size, thumb travel, and — the part that is not
 * merely cosmetic — accessibility: a plain `<button>` announces as a button,
 * never as a switch, exposes no checked state to a screen reader, has no
 * visible focus ring, and has no label association, so the only way to know
 * what it controls is to read the text next to it with your eyes.
 *
 * "Virkja sjálfvirkan umboðsmann" was the one the user noticed, because it sits
 * directly beside real `Switch`es. Fixing that one instance would have left the
 * other four to drift again, which is how it happened in the first place.
 *
 * So the row is a component and the control is `ui/switch` — one implementation,
 * one set of dimensions, one set of keyboard and screen-reader semantics. The
 * Radix switch gives `role="switch"`, `aria-checked`, Space/Enter handling and
 * focus-visible styling for free; the `<label htmlFor>` association makes the
 * text clickable too.
 */
export interface SettingsToggleRowProps {
  /** Required: the label must point at the control it describes. */
  id: string;
  label: string;
  /** Usually `t(...)` text; may include inline emphasis. */
  description?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  disabled?: boolean;
  /** Draw a top divider — the convention for every row after the first. */
  divided?: boolean;
  /** Extra content belonging to this row (an interval slider, a hint). */
  children?: React.ReactNode;
  className?: string;
}

export function SettingsToggleRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  divided = false,
  children,
  className,
}: SettingsToggleRowProps) {
  return (
    <div className={cn(divided && 'mt-5 pt-4 border-t', className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 pr-4">
          <label
            htmlFor={id}
            className={cn('block text-sm font-medium', disabled ? 'opacity-60' : 'cursor-pointer')}
          >
            {label}
          </label>
          {description != null && (
            <div className="text-xs text-muted-foreground mt-0.5">{description}</div>
          )}
        </div>
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          className="shrink-0"
        />
      </div>
      {children != null && <div className="mt-3">{children}</div>}
    </div>
  );
}

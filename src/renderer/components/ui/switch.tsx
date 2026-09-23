import * as React from 'react';
import * as SwitchPrimitives from '@radix-ui/react-switch';

import { cn } from '@/shared/utils/cn';

/**
 * The Radix switch, styled.
 *
 * `id` is forwarded EXPLICITLY. It used to be destructured out of props and then
 * dropped, so every `<Switch id="…">` in the app rendered a button with no id —
 * which silently broke the `<label htmlFor>` association `SettingsToggleRow`
 * documents, meaning a click on the label did nothing and a screen reader had no
 * name for the control. Found by the native Settings acceptance harness, which
 * asks the DOM for `role="switch"`, `aria-checked` and the id, rather than
 * trusting the component's source.
 */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, id, ...props }, ref) => (
  <SwitchPrimitives.Root
    id={id}
    className={cn(
      'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input',
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        'pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0'
      )}
      aria-hidden="true"
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };

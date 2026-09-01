import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { CalendarEvent } from '@/shared/types';
import { format } from 'date-fns';

import { tauriAdapter } from '../lib/tauriAdapter';
export function ReminderManager() {
  const { t } = useTranslation(['shell']);
  const notifiedEventsRef = useRef<Set<string>>(new Set());
  const intervalRef = useRef<NodeJS.Timeout>();

  useEffect(() => {
    // Request notification permission on mount
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }

    // Initial check
    checkReminders();

    // Check every minute
    intervalRef.current = setInterval(checkReminders, 60 * 1000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  const checkReminders = async () => {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return;
    }

    try {
      // Fetch events for the next 24 hours to be safe
      const start = new Date();
      const end = new Date();
      end.setDate(end.getDate() + 1);

      const events: CalendarEvent[] =
        (await tauriAdapter.invoke<any>('event:list', {
          startDate: start.getTime(),
          endDate: end.getTime(),
        })) || [];

      const now = new Date();
      const fifteenMinutesFromNow = new Date(now.getTime() + 15 * 60 * 1000);

      events.forEach((event) => {
        const eventStart = new Date(event.startDate);

        // Check if event is starting soon (within next 15 mins) and hasn't started yet (or just started)
        if (eventStart > now && eventStart <= fifteenMinutesFromNow) {
          const notificationId = `${event.id}_${event.startDate}`; // Unique per recurrence instance

          if (!notifiedEventsRef.current.has(notificationId)) {
            sendNotification(event);
            notifiedEventsRef.current.add(notificationId);
          }
        }
      });
    } catch (error) {
      console.error('[ReminderManager] Failed to check reminders:', error);
    }
  };

  const sendNotification = (event: CalendarEvent) => {
    const timeString = format(new Date(event.startDate), 'HH:mm');
    const notification = new Notification(t('shell:upcomingEventPrefix', { title: event.title }), {
      body: `${timeString} - ${event.description || t('shell:noDescriptionFallback')}`,
      icon: '/icons/icon.ico', // Adjust path if needed
      silent: false,
    });

    notification.onclick = () => {
      window.focus();
      // Optional: Navigate to calendar
    };
  };

  return null; // Headless component
}

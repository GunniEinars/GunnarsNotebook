import { format, formatDistance, formatRelative, isValid, parseISO } from 'date-fns';

export function formatDate(date: Date | string | null, formatStr = 'MMM dd, yyyy'): string {
  if (!date) return '';
  const dateObj = typeof date === 'string' ? parseISO(date) : date;
  if (!isValid(dateObj)) return '';
  return format(dateObj, formatStr);
}

export function formatDateTime(date: Date | string | null): string {
  return formatDate(date, 'MMM dd, yyyy HH:mm');
}

export function formatTimeAgo(date: Date | string | null): string {
  if (!date) return '';
  const dateObj = typeof date === 'string' ? parseISO(date) : date;
  if (!isValid(dateObj)) return '';
  return formatDistance(dateObj, new Date(), { addSuffix: true });
}

export function formatRelativeTime(date: Date | string | null): string {
  if (!date) return '';
  const dateObj = typeof date === 'string' ? parseISO(date) : date;
  if (!isValid(dateObj)) return '';
  return formatRelative(dateObj, new Date());
}

export function isDateInPast(date: Date | string | null): boolean {
  if (!date) return false;
  const dateObj = typeof date === 'string' ? parseISO(date) : date;
  if (!isValid(dateObj)) return false;
  return dateObj < new Date();
}

export function isDateToday(date: Date | string | null): boolean {
  if (!date) return false;
  const dateObj = typeof date === 'string' ? parseISO(date) : date;
  if (!isValid(dateObj)) return false;
  const today = new Date();
  return (
    dateObj.getDate() === today.getDate() &&
    dateObj.getMonth() === today.getMonth() &&
    dateObj.getFullYear() === today.getFullYear()
  );
}

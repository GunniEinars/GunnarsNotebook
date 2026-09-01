import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Folder,
  CheckSquare,
  HelpCircle,
  FileSignature,
  FileText,
  Loader2,
  Users,
} from 'lucide-react';
import { tauriAdapter } from '../lib/tauriAdapter';

// ─── Types ────────────────────────────────────────────────────────────────────

type ResultType = 'Project' | 'Task' | 'RFI' | 'CO' | 'Note' | 'Contact';

interface SearchResult {
  id: string;
  type: ResultType;
  primary: string;
  secondary?: string;
  route: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getText(obj: any, untitledFallback: string, ...keys: string[]): string {
  for (const key of keys) {
    if (obj && typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
  }
  return untitledFallback;
}

function matchesQuery(text: string | undefined, query: string): boolean {
  if (!text) return false;
  return text.toLowerCase().includes(query.toLowerCase());
}

function filterToResults(
  items: any[],
  type: ResultType,
  query: string,
  routeFn: (item: any) => string,
  primaryKeys: string[],
  secondaryKeys: string[],
  searchKeys: string[],
  untitledFallback: string,
): SearchResult[] {
  return items
    .filter((item) => searchKeys.some((k) => matchesQuery(item[k], query)))
    .slice(0, 5)
    .map((item) => ({
      id: String(item.id ?? item.uuid ?? Math.random()),
      type,
      primary: getText(item, untitledFallback, ...primaryKeys),
      secondary: getText(item, untitledFallback, ...secondaryKeys) || undefined,
      route: routeFn(item),
    }));
}

// ─── Icon + colour map ────────────────────────────────────────────────────────

const TYPE_META: Record<
  ResultType,
  { icon: React.ElementType; colour: string }
> = {
  Project:      { icon: Folder,        colour: 'text-blue-500' },
  Task:         { icon: CheckSquare,   colour: 'text-green-500' },
  RFI:          { icon: HelpCircle,    colour: 'text-purple-500' },
  CO:           { icon: FileSignature, colour: 'text-orange-500' },
  Note:         { icon: FileText,      colour: 'text-indigo-500' },
  Contact:      { icon: Users,         colour: 'text-teal-500' },
};

const CATEGORY_ORDER: ResultType[] = ['Project', 'Task', 'RFI', 'CO', 'Note', 'Contact'];

const CATEGORY_LABEL_KEY: Record<ResultType, string> = {
  Project: 'shell:categoryProjects',
  Task: 'shell:categoryTasks',
  RFI: 'shell:categoryRfis',
  CO: 'shell:categoryChangeOrders',
  Note: 'shell:categoryNotes',
  Contact: 'shell:categoryContacts',
};

// ─── Component ────────────────────────────────────────────────────────────────

export function CommandPalette() {
  const { t } = useTranslation(['shell']);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Open / close ─────────────────────────────────────────────────────────

  const closePalette = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setSelectedIndex(0);
  }, []);

  // Focus input when opened
  useEffect(() => {
    if (open) {
      // rAF ensures the element is mounted before focus
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Global keydown listener for Ctrl+K / Cmd+K
  useEffect(() => {
    function handleGlobalKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setOpen((prev) => (prev ? false : true));
        if (!open) {
          setQuery('');
          setResults([]);
          setSelectedIndex(0);
        }
      }
    }
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [open]);

  // ── Search ────────────────────────────────────────────────────────────────

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [projects, tasks, rfis, cos, notes, contacts] = await Promise.all([
        tauriAdapter.invoke<any[]>('project:list', {}).catch(() => []),
        tauriAdapter.invoke<any[]>('task:list', {}).catch(() => []),
        tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => []),
        tauriAdapter.invoke<any[]>('co:list', {}).catch(() => []),
        tauriAdapter.invoke<any[]>('note:list', {}).catch(() => []),
        tauriAdapter.invoke<any[]>('contact:list', {}).catch(() => []),
      ]);

      const untitled = t('shell:untitledFallback');
      const combined: SearchResult[] = [
        ...filterToResults(
          projects, 'Project', q,
          (i) => `/projects/${i.id}`,
          ['name', 'title'],
          ['status', 'client'],
          ['name', 'title', 'client', 'description'],
          untitled,
        ),
        ...filterToResults(
          tasks, 'Task', q,
          () => '/tasks',
          ['title', 'name', 'subject'],
          ['status', 'project_name'],
          ['title', 'name', 'subject', 'description'],
          untitled,
        ),
        ...filterToResults(
          rfis, 'RFI', q,
          () => '/rfis',
          ['subject', 'title', 'name'],
          ['status', 'rfiNo'],
          ['subject', 'title', 'name', 'description'],
          untitled,
        ),
        ...filterToResults(
          cos, 'CO', q,
          () => '/change-orders',
          ['title', 'name', 'subject'],
          ['status', 'coNumber'],
          ['title', 'name', 'subject', 'description'],
          untitled,
        ),
        ...filterToResults(
          notes, 'Note', q,
          () => '/notes',
          ['title', 'content', 'subject'],
          ['project_name', 'tags'],
          ['title', 'content', 'subject'],
          untitled,
        ),
        ...filterToResults(
          contacts, 'Contact', q,
          () => '/contacts',
          ['name', 'company'],
          ['company', 'role'],
          ['name', 'company', 'email', 'role'],
          untitled,
        ),
      ];

      setResults(combined);
      setSelectedIndex(0);
    } finally {
      setLoading(false);
    }
  }, [t]);

  // Debounce query changes
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runSearch(query), 250);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, runSearch]);

  // ── Keyboard navigation inside palette ───────────────────────────────────

  function handlePaletteKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      closePalette();
      return;
    }
    if (!results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const r = results[selectedIndex];
      if (r) navigateTo(r);
    }
  }

  function navigateTo(result: SearchResult) {
    navigate(result.route);
    closePalette();
  }

  // ── Render helpers ────────────────────────────────────────────────────────

  // Group results by type, preserving CATEGORY_ORDER
  const grouped = CATEGORY_ORDER.reduce<{ type: ResultType; items: SearchResult[] }[]>(
    (acc, type) => {
      const items = results.filter((r) => r.type === type);
      if (items.length) acc.push({ type, items });
      return acc;
    },
    [],
  );

  // Flat list for keyboard navigation (same order as rendered)
  const flatList = grouped.flatMap((g) => g.items);

  const hasQuery = query.trim().length > 0;
  const hasResults = results.length > 0;

  // ── JSX ───────────────────────────────────────────────────────────────────

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cp-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[15vh]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closePalette();
          }}
        >
          <motion.div
            key="cp-card"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="w-full max-w-xl bg-background border rounded-2xl shadow-2xl overflow-hidden"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Search input row */}
            <div className="flex items-center px-4 h-12 border-b gap-2">
              {loading ? (
                <Loader2 className="w-4 h-4 text-muted-foreground shrink-0 animate-spin" />
              ) : (
                <Search className="w-4 h-4 text-muted-foreground shrink-0" />
              )}
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handlePaletteKey}
                placeholder={t('shell:searchPlaceholder')}
                className="flex-1 bg-transparent border-none outline-none text-base placeholder:text-muted-foreground/60"
              />
            </div>

            {/* Results / empty state */}
            <div className="max-h-[60vh] overflow-y-auto">
              {!hasQuery && (
                <div className="flex flex-col items-center justify-center gap-3 py-10 text-muted-foreground">
                  <span className="text-sm">{t('shell:typeToSearchHint')}</span>
                  <div className="flex items-center gap-2 flex-wrap justify-center">
                    {CATEGORY_ORDER.map((type) => {
                      const meta = TYPE_META[type];
                      const Icon = meta.icon;
                      return (
                        <span
                          key={type}
                          className={`flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${meta.colour} border-current/20 bg-current/5`}
                        >
                          <Icon className="w-3 h-3" />
                          {t(CATEGORY_LABEL_KEY[type])}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {hasQuery && !loading && !hasResults && (
                <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                  {t('shell:noResultsForQuery', { query })}
                </div>
              )}

              {hasQuery && hasResults && (
                <>
                  {grouped.map(({ type, items }) => {
                    const meta = TYPE_META[type];
                    const Icon = meta.icon;
                    return (
                      <div key={type}>
                        <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground bg-muted/30">
                          {t(CATEGORY_LABEL_KEY[type])}
                        </div>
                        {items.map((result) => {
                          const flatIdx = flatList.indexOf(result);
                          const isSelected = flatIdx === selectedIndex;
                          return (
                            <div
                              key={result.id}
                              className={`px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-colors ${
                                isSelected ? 'bg-muted' : 'hover:bg-muted/60'
                              }`}
                              onMouseEnter={() => setSelectedIndex(flatIdx)}
                              onClick={() => navigateTo(result)}
                            >
                              {/* Icon */}
                              <Icon className={`w-4 h-4 shrink-0 ${meta.colour}`} />

                              {/* Text */}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium leading-tight truncate">
                                  {result.primary}
                                </p>
                                {result.secondary && result.secondary !== t('shell:untitledFallback') && (
                                  <p className="text-xs text-muted-foreground leading-tight truncate mt-0.5">
                                    {result.secondary}
                                  </p>
                                )}
                              </div>

                              {/* Type label */}
                              <span className="text-[10px] text-muted-foreground shrink-0 font-medium">
                                {result.type}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {/* Footer */}
            <div className="border-t px-4 py-2 flex items-center gap-3 text-[11px] text-muted-foreground">
              <span><kbd className="font-mono">↑↓</kbd> {t('shell:navigateHint')}</span>
              <span><kbd className="font-mono">↵</kbd> {t('shell:openHint')}</span>
              <span><kbd className="font-mono">esc</kbd> {t('shell:closeHint')}</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

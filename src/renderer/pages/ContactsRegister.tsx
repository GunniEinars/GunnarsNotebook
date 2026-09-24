/**
 * Contacts Register — contractor / consultant contact registry.
 * Auto-populated from RFI/CO/Submittal sent_to fields; editable by user.
 * Schema v17: project_contacts table.
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, Users, UsersRound, Download, RefreshCw, Search, Building2, Mail, Phone, X, Pencil } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { Checkbox } from '../components/ui/checkbox';
import { Badge } from '../components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { useToast } from '../components/ui/toast';
import { tauriAdapter } from '../lib/tauriAdapter';
import { emitDataChanged } from '../lib/toolExecutor';
import { downloadCSV } from '../lib/exportUtils';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import type { ProjectContact } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';

// Derived from the ts-rs–generated wire type (Rust ProjectContact = source of truth).
// Structurally identical — a Rust field rename/retype now fails compilation here.
export interface Contact extends ProjectContact {}

const EMPTY_FORM: Partial<Contact> = {
  name: '', company: '', email: '', phone: '', role: '', notes: '', isInternal: false,
};

interface Props {
  /**
   * Scope to one project. Every other register takes this and renders as a
   * project tab; contacts did not, so from inside a project there was no way to
   * see who was on it — you had to leave for the global register and filter by
   * eye. `projects` is a JSON array of ids on the row.
   */
  projectId?: string;
}

export function ContactsRegister({ projectId }: Props = {}) {
  const toast = useToast();
  const { t } = useTranslation(['contacts', 'common']);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCompany, setFilterCompany] = useState('');
  const [filterInternal, setFilterInternal] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [form, setForm] = useState<Partial<Contact>>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [allProjects, setAllProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [linkedProjectIds, setLinkedProjectIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const data = await tauriAdapter.invoke<Contact[]>('contact:list', {});
      const all = data || [];
      // Filtered here rather than in SQL: `projects` is a JSON array on the row,
      // and a contact with no project links belongs to none rather than all.
      setContacts(
        projectId
          ? all.filter((c) => {
              try {
                const ids: unknown = JSON.parse(c.projects || '[]');
                return Array.isArray(ids) && ids.includes(projectId);
              } catch {
                return false;
              }
            })
          : all
      );
    } catch (err) {
      toast.error(t('contacts:loadFailed'), String(err));
    } finally {
      setLoading(false);
    }
  }, [toast, projectId, t]);

  useEffect(() => { load(); }, [load]);

  // Load projects once for the project-linking picker
  useEffect(() => {
    tauriAdapter.invoke<Array<{ id: string; name: string }>>('project:list', undefined)
      .then((list) => setAllProjects(list || []))
      .catch(() => {});
  }, []);

  const openCreate = () => {
    setEditingContact(null);
    setForm(EMPTY_FORM);
    // Pre-link to the project being viewed — creating a contact from a project
    // tab and having it belong to no project is a small, repeated annoyance.
    setLinkedProjectIds(projectId ? [projectId] : []);
    setDialogOpen(true);
  };

  const openEdit = (c: Contact) => {
    setEditingContact(c);
    setForm({ name: c.name, company: c.company, email: c.email, phone: c.phone, role: c.role, notes: c.notes, isInternal: c.isInternal });
    try {
      const ids: string[] = JSON.parse(c.projects || '[]');
      setLinkedProjectIds(Array.isArray(ids) ? ids : []);
    } catch {
      setLinkedProjectIds([]);
    }
    setDialogOpen(true);
  };

  const toggleProject = (projectId: string) => {
    setLinkedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const handleSave = async () => {
    if (!form.name?.trim()) { toast.error(t('contacts:nameRequiredError')); return; }
    setSaving(true);
    try {
      // `projects` must go over IPC as a raw array, not a pre-stringified JSON
      // string. Rust's contact_create/contact_update do `.to_string()` on the
      // incoming serde_json::Value — for a Value::Array that IS the array's
      // JSON text, but for a Value::String it re-encodes the string with an
      // extra layer of quoting/escaping. A stringified array stored that way
      // round-trips into something JSON.parse resolves to a *string*, not an
      // array — so every project link made through this form was silently
      // discarded the moment isArray() was checked on read.
      const payload = { ...form, projects: linkedProjectIds };
      // Announce the write: the Team page and the communications pipeline's
      // project-membership signal both read contacts, and neither heard a
      // change made HERE (only Atlas's tool path emitted one) — so removing a
      // person from a project was not seen until a manual refresh.
      if (editingContact) {
        await tauriAdapter.invoke('contact:update', { id: editingContact.id, data: payload });
        emitDataChanged({ type: 'contact', action: 'update', id: editingContact.id });
        toast.success(t('contacts:contactUpdated'));
      } else {
        const created = await tauriAdapter.invoke<{ id?: string }>('contact:create', { data: payload });
        emitDataChanged({ type: 'contact', action: 'create', id: created?.id ?? '' });
        toast.success(t('contacts:contactCreated'));
      }
      setDialogOpen(false);
      load();
    } catch (err) {
      toast.error(t('common:saveFailed'), String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      await tauriAdapter.invoke('contact:delete', deletingId);
      emitDataChanged({ type: 'contact', action: 'delete', id: deletingId });
      toast.success(t('contacts:contactDeleted'));
      setDeletingId(null);
      load();
    } catch (err) {
      toast.error(t('common:deleteFailed'), String(err));
    }
  };

  const handleExtract = async () => {
    setExtracting(true);
    try {
      const count = await tauriAdapter.invoke<number>('contact:extractFromRegisters', {});
      if (count > 0) emitDataChanged({ type: 'contact', action: 'create', id: '' });
      toast.success(
        count > 0 ? t('contacts:extractedCount', { n: count }) : t('contacts:noNewContacts'),
        count > 0 ? t('contacts:extractedDetail') : t('contacts:allExtracted')
      );
      load();
    } catch (err) {
      toast.error(t('contacts:extractionFailed'), String(err));
    } finally {
      setExtracting(false);
    }
  };

  const handleCSV = () => {
    const rows = filtered.map((c) => [
      c.name, c.company, c.email, c.phone, c.role, c.notes, c.source,
      formatDate(c.createdAt),
    ]);
    downloadCSV(
      [t('common:name'), t('common:company'), t('common:email'), t('common:phone'), t('common:role'), t('common:notes'), t('contacts:csvSource'), t('contacts:csvAdded')],
      rows,
      'contacts.csv'
    );
    toast.success(t('common:csvDownloaded'));
  };

  // Unique companies for quick filter chips
  const companies = [...new Set(contacts.map((c) => c.company).filter(Boolean))].sort();

  const filtered = contacts.filter((c) => {
    const q = search.toLowerCase();
    const matchSearch = !q ||
      c.name.toLowerCase().includes(q) ||
      c.company.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.role.toLowerCase().includes(q);
    const matchCompany = !filterCompany || c.company === filterCompany;
    const matchInternal = !filterInternal || c.isInternal;
    return matchSearch && matchCompany && matchInternal;
  });

  const grouped = filtered.reduce<Record<string, Contact[]>>((acc, c) => {
    const key = c.company || '—';
    if (!acc[key]) acc[key] = [];
    acc[key].push(c);
    return acc;
  }, {});

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/40">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-primary/70" />
          <h1 className="text-lg font-semibold">{t('contacts:title')}</h1>
          <Badge variant="outline" className="text-xs">{contacts.length}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExtract}
            disabled={extracting}
            className="gap-1.5 text-xs"
            title={t('contacts:extractTooltip')}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`} />
            {t('contacts:extractFromRegisters')}
          </Button>
          <Button variant="outline" size="sm" onClick={handleCSV} className="gap-1.5 text-xs">
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>
          <Button size="sm" onClick={openCreate} className="gap-1.5 text-xs">
            <Plus className="h-3.5 w-3.5" />
            {t('contacts:addContact')}
          </Button>
        </div>
      </div>

      {/* Search + company filter */}
      <div className="px-6 py-3 flex items-center gap-3 flex-wrap border-b border-border/20">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/50" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('contacts:searchPlaceholder')}
            className="pl-8 h-8 text-sm"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2">
              <X className="h-3 w-3 text-muted-foreground/50" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge
            variant={!filterCompany ? 'default' : 'outline'}
            className="cursor-pointer text-xs"
            onClick={() => setFilterCompany('')}
          >
            {t('common:all')}
          </Badge>
          {companies.slice(0, 8).map((co) => (
            <Badge
              key={co}
              variant={filterCompany === co ? 'default' : 'outline'}
              className="cursor-pointer text-xs"
              onClick={() => setFilterCompany(filterCompany === co ? '' : co)}
            >
              {co}
            </Badge>
          ))}
          <Badge
            variant={filterInternal ? 'default' : 'outline'}
            className="cursor-pointer text-xs gap-1"
            onClick={() => setFilterInternal((v) => !v)}
          >
            <UsersRound className="h-3 w-3" />
            {t('contacts:teamOnlyFilter')}
          </Badge>
        </div>
      </div>

      {/* Contact list */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">{t('common:loading')}</p>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <Users className="h-10 w-10 mx-auto mb-3 opacity-20" />
            <p className="text-sm">{t('contacts:noContactsYet')}</p>
            <p className="text-xs mt-1">{t('contacts:extractHint', { button: t('contacts:extractFromRegisters') })}</p>
          </div>
        ) : (
          <div className="space-y-6">
            {Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).map(([company, items]) => (
              <div key={company}>
                <div className="flex items-center gap-2 mb-2">
                  <Building2 className="h-3.5 w-3.5 text-muted-foreground/50" />
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">{company}</h3>
                  <span className="text-[10px] text-muted-foreground/40">({items.length})</span>
                </div>
                <div className="space-y-1.5">
                  {items.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-muted/20 hover:bg-muted/40 border border-border/30 cursor-pointer group transition-colors"
                      onClick={() => openEdit(c)}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium truncate">{c.name}</span>
                          {c.isInternal && (
                            <Badge variant="outline" className="text-[10px] h-4 px-1.5 shrink-0 gap-0.5 text-primary border-primary/30">
                              <UsersRound className="h-2.5 w-2.5" />
                              {t('contacts:internalBadge')}
                            </Badge>
                          )}
                          {c.role && (
                            <Badge variant="outline" className="text-[10px] h-4 px-1.5 shrink-0">{c.role}</Badge>
                          )}
                          {c.source !== 'manual' && (
                            <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-muted-foreground/50 shrink-0">
                              {t('contacts:fromSource', { source: c.source })}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground/60 flex-wrap">
                          {c.email && (
                            <span className="flex items-center gap-1 truncate">
                              <Mail className="h-2.5 w-2.5 shrink-0" />{c.email}
                            </span>
                          )}
                          {c.phone && (
                            <span className="flex items-center gap-1 shrink-0">
                              <Phone className="h-2.5 w-2.5" />{c.phone}
                            </span>
                          )}
                          {(() => {
                            try {
                              const ids: string[] = JSON.parse(c.projects || '[]');
                              const names = ids
                                .map((id) => allProjects.find((p) => p.id === id)?.name)
                                .filter(Boolean) as string[];
                              if (names.length === 0) return null;
                              return (
                                <span className="text-[10px] text-primary/50 shrink-0">
                                  {names.slice(0, 2).join(', ')}{names.length > 2 ? ` +${names.length - 2}` : ''}
                                </span>
                              );
                            } catch { return null; }
                          })()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground hover:bg-muted/60"
                          onClick={(e) => { e.stopPropagation(); openEdit(c); }}
                          title={t('contacts:editContact')}
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-400/10"
                          onClick={(e) => { e.stopPropagation(); setDeletingId(c.id); }}
                          title={t('contacts:deleteContact')}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(v) => !v && setDialogOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingContact ? t('contacts:editContactTitle') : t('contacts:addContactTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">{t('contacts:nameRequired')}</label>
              <Input value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('contacts:namePlaceholder')} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">{t('common:company')}</label>
                <Input value={form.company ?? ''} onChange={(e) => setForm({ ...form, company: e.target.value })} placeholder={t('contacts:companyPlaceholder')} />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">{t('common:role')}</label>
                <Input value={form.role ?? ''} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder={t('contacts:rolePlaceholder')} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">{t('common:email')}</label>
                <Input value={form.email ?? ''} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder={t('contacts:emailPlaceholder')} type="email" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">{t('common:phone')}</label>
                <Input value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder={t('contacts:phonePlaceholder')} />
              </div>
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">{t('common:notes')}</label>
              <Textarea
                value={form.notes ?? ''}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder={t('contacts:notesPlaceholder')}
                rows={2}
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox
                checked={!!form.isInternal}
                onCheckedChange={(v) => setForm({ ...form, isInternal: v === true })}
              />
              <span className="flex items-center gap-1.5">
                <UsersRound className="h-3.5 w-3.5 text-muted-foreground" />
                {t('contacts:internalToggleLabel')}
              </span>
            </label>
            {allProjects.length > 0 && (
              <div>
                <label className="text-xs text-muted-foreground mb-1.5 block">{t('contacts:linkedProjects')}</label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {allProjects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProject(p.id)}
                      className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                        linkedProjectIds.includes(p.id)
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-muted/20 text-muted-foreground border-border/40 hover:bg-muted/50'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                {linkedProjectIds.length > 0 && (
                  <p className="text-[10px] text-muted-foreground/50 mt-1">
                    {linkedProjectIds.length === 1
                      ? t('contacts:linkedProjectsCountOne', { n: linkedProjectIds.length })
                      : t('contacts:linkedProjectsCountOther', { n: linkedProjectIds.length })}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{t('common:cancel')}</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? t('common:saving') : t('common:save')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deletingId}
        onOpenChange={(v) => !v && setDeletingId(null)}
        title={t('contacts:deleteConfirmTitle')}
        description={t('contacts:deleteConfirmDescription')}
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default ContactsRegister;

/**
 * Export Dialog Component (Phase 1.3)
 *
 * Provides UI for exporting project data in various formats.
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, FileText, Table, FileSpreadsheet, Cloud, Download } from 'lucide-react';
import type { Project, Task, Note, TimeSummary } from '../../../shared/types';
import { exportProjectData, type ExportFormat, type ExportOptions } from '../../lib/exportService';

interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project;
  tasks: Task[];
  notes: Note[];
  timeSummary?: TimeSummary;
}

export function ExportDialog({
  isOpen,
  onClose,
  project,
  tasks,
  notes,
  timeSummary,
}: ExportDialogProps) {
  const { t } = useTranslation(['project', 'common']);
  const formatOptions: {
    value: ExportFormat;
    label: string;
    icon: React.ReactNode;
    description: string;
  }[] = [
    {
      value: 'pdf',
      label: t('project:exportFormatPdfLabel'),
      icon: <FileText className="w-5 h-5" />,
      description: t('project:exportFormatPdfDescription'),
    },
    {
      value: 'csv',
      label: t('project:exportFormatCsvLabel'),
      icon: <Table className="w-5 h-5" />,
      description: t('project:exportFormatCsvDescription'),
    },
    {
      value: 'json',
      label: t('project:exportFormatJsonLabel'),
      icon: <FileSpreadsheet className="w-5 h-5" />,
      description: t('project:exportFormatJsonDescription'),
    },
    {
      value: 'google-sheets',
      label: t('project:exportFormatGoogleSheetsLabel'),
      icon: <Cloud className="w-5 h-5" />,
      description: t('project:exportFormatGoogleSheetsDescription'),
    },
  ];
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [includeTasks, setIncludeTasks] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeTimeEntries, setIncludeTimeEntries] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async () => {
    if (exporting) {
      console.log('[ExportDialog] Export already in progress, ignoring duplicate');
      return;
    }

    setExporting(true);
    setError(null);

    try {
      const options: ExportOptions = {
        format,
        includeTasks,
        includeNotes,
        includeTimeEntries,
      };

      await exportProjectData(project, tasks, notes, timeSummary, options);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('project:exportFailed'));
    } finally {
      setExporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-lg">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">{t('project:exportDialogTitle')}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-4">
          {/* Format Selection */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-3">{t('project:exportFormatLabel')}</label>
            <div className="grid grid-cols-2 gap-3">
              {formatOptions.map((option) => (
                <button
                  key={option.value}
                  onClick={() => setFormat(option.value)}
                  className={`flex items-start gap-3 p-3 rounded-lg border-2 text-left transition-colors ${
                    format === option.value
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950 dark:border-blue-400'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  <div
                    className={`mt-0.5 ${format === option.value ? 'text-blue-600' : 'text-gray-400'}`}
                  >
                    {option.icon}
                  </div>
                  <div>
                    <div
                      className={`font-medium ${format === option.value ? 'text-blue-900' : 'text-gray-900'}`}
                    >
                      {option.label}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">{option.description}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Include Options */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-3">
              {t('project:includeInExportLabel')}
            </label>
            <div className="space-y-2">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={includeTasks}
                  onChange={(e) => setIncludeTasks(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-gray-700">{t('project:exportTasksLabel', { n: tasks.length })}</span>
              </label>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-gray-700">{t('project:exportNotesLabel', { n: notes.length })}</span>
              </label>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={includeTimeEntries}
                  onChange={(e) => setIncludeTimeEntries(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  disabled={!timeSummary}
                />
                <span className={`text-sm ${timeSummary ? 'text-gray-700' : 'text-gray-400'}`}>
                  {timeSummary ? t('project:exportTimeEntriesLabel', { n: timeSummary.entries.length }) : t('project:exportTimeEntriesNoData')}
                </span>
              </label>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Info Box */}
          {format === 'google-sheets' && (
            <div className="mb-4 p-3 bg-yellow-50 dark:bg-yellow-950 border border-yellow-200 dark:border-yellow-800 rounded-lg text-sm text-yellow-700 dark:text-yellow-300">
              {t('project:googleSheetsInfo')}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200 bg-gray-50 rounded-b-lg">
          <button
            onClick={onClose}
            className="px-4 py-2 text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
            disabled={exporting}
          >
            {t('common:cancel')}
          </button>
          <button
            onClick={handleExport}
            disabled={exporting || (!includeTasks && !includeNotes && !includeTimeEntries)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {exporting ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {t('project:exporting')}
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                {t('common:export')}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ExportDialog;

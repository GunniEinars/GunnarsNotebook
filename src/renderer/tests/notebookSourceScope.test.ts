/**
 * The ONE source-scope rule for a Notebook/project Atlas turn.
 *
 * These are the cases the owner experience turns on:
 *   - a project-level question reads ALL linked Notebook folders;
 *   - the open folder is a browse location, not the default boundary;
 *   - checked documents narrow the turn only when that scope is explicit;
 *   - an unusable scope falls back to a scope that actually exists and says so.
 */
import { describe, expect, it } from 'vitest';
import {
  defaultNotebookSourceScope,
  resolveNotebookSourceScope,
} from '../lib/notebookSourceScope';

describe('notebook source scope', () => {
  it('defaults to the whole project when one is selected', () => {
    expect(defaultNotebookSourceScope('project-a')).toBe('project');
    expect(defaultNotebookSourceScope(undefined)).toBe('folder');
  });

  it('project scope passes no folder ids, so the link table is the boundary', () => {
    const resolved = resolveNotebookSourceScope({
      scope: 'project',
      projectId: 'project-a',
      knowledgeBaseId: 'kb-1',
      selectedDocumentIds: [],
    });
    expect(resolved.scope).toBe('project');
    expect(resolved.projectId).toBe('project-a');
    expect(resolved.kbIds).toBeUndefined();
    expect(resolved.fellBack).toBe(false);
  });

  it('the folder scope passes exactly the open Notebook', () => {
    const resolved = resolveNotebookSourceScope({
      scope: 'folder',
      projectId: 'project-a',
      knowledgeBaseId: 'kb-1',
    });
    expect(resolved.scope).toBe('folder');
    expect(resolved.kbIds).toEqual(['kb-1']);
  });

  it('checked documents narrow the turn only in the documents scope', () => {
    const documents = resolveNotebookSourceScope({
      scope: 'documents',
      projectId: 'project-a',
      knowledgeBaseId: 'kb-1',
      selectedDocumentIds: ['doc-1', 'doc-2'],
    });
    expect(documents.scope).toBe('documents');
    expect(documents.selectedDocumentIds).toEqual(['doc-1', 'doc-2']);

    const project = resolveNotebookSourceScope({
      scope: 'project',
      projectId: 'project-a',
      knowledgeBaseId: 'kb-1',
      selectedDocumentIds: ['doc-1'],
    });
    expect(project.scope).toBe('project');
    expect(project.selectedDocumentIds).toEqual([]);
  });

  it('falls back honestly when the requested scope cannot be used', () => {
    const noProject = resolveNotebookSourceScope({
      scope: 'project',
      knowledgeBaseId: 'kb-1',
    });
    expect(noProject.scope).toBe('folder');
    expect(noProject.fellBack).toBe(true);
    expect(noProject.reason).toContain('no project');

    const noDocuments = resolveNotebookSourceScope({
      scope: 'documents',
      projectId: 'project-a',
      knowledgeBaseId: 'kb-1',
    });
    expect(noDocuments.scope).toBe('project');
    expect(noDocuments.fellBack).toBe(true);
  });

  it('legacy callers with checked documents keep the documents scope', () => {
    const resolved = resolveNotebookSourceScope({
      knowledgeBaseId: 'kb-1',
      projectId: 'project-a',
      selectedDocumentIds: ['doc-1'],
    });
    expect(resolved.scope).toBe('documents');
  });
});

/**
 * Phase 3.77 — attachment CAPABILITY CLASSES and the intent policy.
 *
 * The real-mailbox review proved a message with one structural PDF and nine
 * inline signature images, all `Type = 1`. Before images were readable that was
 * invisible; after, it would have offered the user a choice among logos. These
 * tests are the deterministic guard: a document request never sees an image, a
 * visual request sees images with provider-inline names last, several real
 * photos ask instead of picking by array order, and the project lock holds
 * whatever the caller passes.
 */

import { describe, expect, it } from 'vitest';
import {
  capabilityOf,
  isDocumentCandidate,
  isInlineStyleImageName,
  isVisualCandidate,
} from '../lib/attachments/capability';
import { resolveAttachment } from '../lib/attachments/resolve';

const PROJECT = 'p1';

const row = (attachments: string[], over: Record<string, any> = {}) =>
  ({
    id: 'comm-1',
    projectId: PROJECT,
    provider: 'outlook',
    kind: 'email',
    subject: 'RE: M-hús, gólfþol í framleiðslusal',
    senderName: 'Hekla Birna',
    senderEmail: 'hekla@example.is',
    timestamp: Date.UTC(2026, 8, 26),
    dismissed: false,
    rawMetadata: JSON.stringify({ attachments }),
    ...over,
  }) as any;

describe('capabilityOf — the deterministic classes', () => {
  it('documents, images and provider-inline images classify apart', () => {
    expect(capabilityOf('Structural-note.pdf')).toBe('text_document');
    expect(capabilityOf('notes.DOCX')).toBe('text_document');
    expect(capabilityOf('site-photo-wall.jpg')).toBe('visual_image');
    expect(capabilityOf('IMG_0421.JPEG')).toBe('visual_image');
    expect(capabilityOf('scan.png')).toBe('visual_image');
    expect(capabilityOf('image001.png')).toBe('decorative_or_inline');
    // The provider pads to three digits; a two-digit name is NOT its pattern.
    expect(capabilityOf('image012.jpg')).toBe('decorative_or_inline');
    expect(capabilityOf('image12.jpg')).toBe('visual_image');
    expect(capabilityOf('Image009.png')).toBe('decorative_or_inline');
    expect(capabilityOf('setup.exe')).toBe('unsupported');
    expect(capabilityOf('archive.zip')).toBe('unsupported');
    expect(capabilityOf('drawing.dwg')).toBe('unsupported');
    expect(capabilityOf('noextension')).toBe('unsupported');
  });

  it('the inline pattern is the provider\'s own naming, not a guess at the photo', () => {
    expect(isInlineStyleImageName('image001.png')).toBe(true);
    expect(isInlineStyleImageName('image0001.jpg')).toBe(true);
    expect(isInlineStyleImageName('site-photo.jpg')).toBe(false);
    expect(isInlineStyleImageName('image_from_site.jpg')).toBe(false);
    expect(isInlineStyleImageName('image001.pdf')).toBe(false);
  });

  it('eligibility is class-scoped', () => {
    expect(isDocumentCandidate('report.pdf')).toBe(true);
    expect(isDocumentCandidate('photo.jpg')).toBe(false);
    expect(isVisualCandidate('photo.jpg')).toBe(true);
    expect(isVisualCandidate('image001.png')).toBe(true);
    expect(isVisualCandidate('report.pdf')).toBe(false);
  });
});

describe('the nine-signature regression', () => {
  const message = row(['structural.pdf', ...Array.from({ length: 9 }, (_, i) => `image00${i + 1}.png`)]);

  it('"read the attachment" resolves the PDF without asking about logos', () => {
    const resolution = resolveAttachment([message], {}, PROJECT);
    expect(resolution.kind).toBe('resolved');
    if (resolution.kind === 'resolved') {
      expect(resolution.candidate.fileName).toBe('structural.pdf');
      expect(resolution.candidate.attachmentIndex).toBe(0);
    }
  });

  it('a visual request in the same message does not pick a logo by order', () => {
    const resolution = resolveAttachment([message], { visual: true }, PROJECT);
    // Nine inline-looking PNGs, no real image: that is ambiguous, so it ASKS.
    expect(resolution.kind).toBe('ambiguous');
  });

  it('one real site photo among nine signatures resolves on a visual request', () => {
    const withPhoto = row(['structural.pdf', ...Array.from({ length: 9 }, (_, i) => `image00${i + 1}.png`), 'site-photo-wall.jpg']);
    const resolution = resolveAttachment([withPhoto], { visual: true }, PROJECT);
    expect(resolution.kind).toBe('resolved');
    if (resolution.kind === 'resolved') {
      expect(resolution.candidate.fileName).toBe('site-photo-wall.jpg');
      expect(resolution.candidate.attachmentIndex).toBe(10);
    }
  });

  it('a decorative-looking image is only ever resolved alone, on an explicit visual request', () => {
    const signatureOnly = row(['sheet.pdf', 'image001.png']);
    expect(resolveAttachment([signatureOnly], {}, PROJECT).kind).toBe('resolved');
    const visual = resolveAttachment([signatureOnly], { visual: true }, PROJECT);
    expect(visual.kind).toBe('resolved');
    if (visual.kind === 'resolved') expect(visual.candidate.fileName).toBe('image001.png');
  });
});

describe('several real photos — ambiguity asks, never array order', () => {
  it('three site photos with "look at the photo" refuse with the list', () => {
    const message = row(['IMG_0421.jpg', 'IMG_0422.jpg', 'IMG_0423.jpg']);
    const resolution = resolveAttachment([message], { visual: true }, PROJECT);
    expect(resolution.kind).toBe('ambiguous');
    if (resolution.kind === 'ambiguous') {
      expect(resolution.candidates.map((c) => c.fileName)).toEqual(['IMG_0421.jpg', 'IMG_0422.jpg', 'IMG_0423.jpg']);
    }
  });

  it('a named photo resolves by filename within the message', () => {
    const message = row(['IMG_0421.jpg', 'IMG_0422.jpg', 'IMG_0423.jpg']);
    const resolution = resolveAttachment([message], { visual: true, filename: 'IMG_0422.jpg' }, PROJECT);
    expect(resolution.kind).toBe('resolved');
    if (resolution.kind === 'resolved') expect(resolution.candidate.fileName).toBe('IMG_0422.jpg');
  });
});

describe('scope and intent edges', () => {
  it('an image-only message tells a document request that images need a visual ask', () => {
    const message = row(['site-photo-wall.jpg']);
    const resolution = resolveAttachment([message], {}, PROJECT);
    expect(resolution.kind).toBe('not-found');
    if (resolution.kind === 'not-found') expect(resolution.excludedVisuals).toBe(1);
  });

  it('a visual request with only documents on record is not-found', () => {
    const message = row(['report.pdf']);
    expect(resolveAttachment([message], { visual: true }, PROJECT).kind).toBe('not-found');
  });

  // Native journey S5, replayed: the description matches an IMAGE while the
  // project also holds unrelated PDFs. Answering with a list of those PDFs and
  // nothing else hides the file the user actually meant.
  it('a document request whose description matches an image names that image', () => {
    const photoMessage = row(['site-photo-wall.jpg'], { id: 'comm-photo', senderName: 'Ljósmyndari Ljósmyndason' });
    const pdfMessage = row(['mixed.pdf'], { id: 'comm-pdf', senderName: 'Blöndungur Blandason' });
    const resolution = resolveAttachment([photoMessage, pdfMessage], { from: 'Ljósmyndari' }, PROJECT);
    expect(resolution.kind).toBe('not-found');
    if (resolution.kind === 'not-found') {
      expect((resolution.matchedExcludedImages ?? []).map((c) => c.fileName)).toEqual(['site-photo-wall.jpg']);
      // The unrelated documents are still listed as what IS readable.
      expect(resolution.available.map((c) => c.fileName)).toEqual(['mixed.pdf']);
    }
  });

  it('the mirror case: a visual request whose description matches a document names that document', () => {
    const photoMessage = row(['site-photo-wall.jpg'], { id: 'comm-photo', senderName: 'Ljósmyndari Ljósmyndason' });
    const pdfMessage = row(['Structural-note.pdf'], { id: 'comm-pdf', senderName: 'Skanni Skannason' });
    const resolution = resolveAttachment([photoMessage, pdfMessage], { visual: true, from: 'Skanni' }, PROJECT);
    expect(resolution.kind).toBe('not-found');
    if (resolution.kind === 'not-found') {
      expect((resolution.matchedExcludedDocuments ?? []).map((c) => c.fileName)).toEqual(['Structural-note.pdf']);
    }
  });

  it('no false note: an unmatched description produces neither matched list', () => {
    const photoMessage = row(['site-photo-wall.jpg'], { id: 'comm-photo', senderName: 'Ljósmyndari Ljósmyndason' });
    const pdfMessage = row(['mixed.pdf'], { id: 'comm-pdf', senderName: 'Blöndungur Blandason' });
    const resolution = resolveAttachment([photoMessage, pdfMessage], { from: 'Enginn' }, PROJECT);
    expect(resolution.kind).toBe('not-found');
    if (resolution.kind === 'not-found') {
      expect(resolution.matchedExcludedImages).toBeUndefined();
      expect(resolution.available).toHaveLength(1);
    }
  });

  it('the project lock drops a row naming another project, whatever the caller passed', () => {
    const foreign = row(['site-photo-wall.jpg'], { projectId: 'p2' });
    const resolution = resolveAttachment([foreign], { visual: true }, PROJECT);
    expect(resolution.kind).toBe('not-found');
    if (resolution.kind === 'not-found') expect(resolution.excludedVisuals).toBeUndefined();
  });

  it('same filename in two projects: only this project\'s row is offered', () => {
    const mine = row(['Structural-note.pdf'], { id: 'comm-mine' });
    const theirs = row(['Structural-note.pdf'], { id: 'comm-theirs', projectId: 'p2' });
    const resolution = resolveAttachment([mine, theirs], {}, PROJECT);
    expect(resolution.kind).toBe('resolved');
    if (resolution.kind === 'resolved') expect(resolution.candidate.communication.id).toBe('comm-mine');
  });
});

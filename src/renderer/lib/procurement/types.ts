/**
 * Procurement (tendering) register — frontend domain types.
 *
 * These DERIVE from the ts-rs–generated wire types (Rust = source of truth), so a
 * Rust field rename/retype fails compilation here. The wire `data: unknown` JSON blob
 * is narrowed to the nested shapes below (milestones, queries, clarifications, addenda).
 *
 * All dates are epoch-millisecond numbers (GN convention), NOT ISO strings — this is the
 * key adaptation from the original ProcureTrack model, which used string dates.
 */

import type { ProcurementPackage as PackageWire, ProcurementBidder as BidderWire } from '../bindings';

// ── Enums (free-text in the DB, constrained here for the UI) ────────────────────

export const PACKAGE_STATUSES = [
  'Planning', 'Pre-Bid', 'Bidding', 'Evaluation', 'Award', 'Contract', 'Complete', 'On Hold', 'Cancelled',
] as const;
export type PackageStatus = (typeof PACKAGE_STATUSES)[number];

export const BIDDER_STATUSES = [
  'Invited', 'Confirmed', 'No Bid', 'Submitted', 'Under Evaluation', 'Shortlisted', 'Winning', 'Non-Winning', 'Disqualified',
] as const;
export type BidderStatus = (typeof BIDDER_STATUSES)[number];

export type TrafficLight = 'red' | 'yellow' | 'green';
export type QueryStatus = 'Pending' | 'Answered' | 'Overdue';

// ── Nested JSON shapes (stored in the `data` blob) ──────────────────────────────

export interface TenderQuery {
  index: number;            // Q1, Q2, …
  queryText?: string;
  receivedDate: number;     // ms
  answeredDate?: number | null;
  status: QueryStatus;
}

export interface Clarification {
  index: number;            // C1, C2, …
  requestText?: string;
  sentDate: number;
  receivedDate?: number | null;
  status: 'Pending' | 'Resolved';
}

export interface Addendum {
  number: number;           // 01, 02, …
  title?: string;
  issueDate?: number | null;
  description?: string;
}

export interface BidderData {
  preBid?: { biddersListApprovalDate?: number | null };
  bidding?: { bidInvitationLetterDate?: number | null };
  evaluation?: {
    technicalEvaluationDate?: number | null;
    technicalScore?: number | null;
    commercialEvaluationDate?: number | null;
    commercialScore?: number | null;
    recommendationToAwardDate?: number | null;
    notes?: string;
  };
  closing?: {
    letterOfRegretDate?: number | null;
    contractSignatureDate?: number | null;
    contractNumber?: string;
  };
  queries?: TenderQuery[];
  clarifications?: Clarification[];
  /** addendum number → acknowledged date (ms) */
  addendaAck?: Record<string, number>;
}

export interface PackageData {
  addenda?: Addendum[];
  config?: { queryCount?: number; addendaCount?: number; clarificationCount?: number };
}

// ── Derived front-end types ─────────────────────────────────────────────────────

export interface ProcPackage extends Omit<PackageWire, 'data'> {
  data: PackageData;
  projectName?: string;     // UI-only enrichment
}

export interface ProcBidder extends Omit<BidderWire, 'data'> {
  data: BidderData;
}

/** Coerce a wire package (data: unknown) into the narrowed front-end type. */
export function toProcPackage(w: PackageWire, projectName?: string): ProcPackage {
  return { ...w, data: (w.data as PackageData) ?? {}, projectName };
}
export function toProcBidder(w: BidderWire): ProcBidder {
  return { ...w, data: (w.data as BidderData) ?? {} };
}

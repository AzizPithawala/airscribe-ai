/**
 * AirScribe AI — IndexedDB Database Schema (Dexie.js)
 * §4.1: "IndexedDB (Dexie.js) — Typed schema, Promise API, efficient binary storage"
 * §8.3: Data Schema Reference
 *
 * Only tables the app actually uses are declared: `feedback` (user corrections) and `models`
 * (model version registry). The never-used strokes/sessions/settings tables were dropped
 * (settings live in localStorage via zustand-persist).
 */

import Dexie, { type EntityTable } from 'dexie';
import { FEEDBACK_RETENTION_DAYS } from '../constants';
import type { FeedbackEntry } from '../types';

// ─── Table Interfaces (§8.3) ────────────────────────────────────────────────

/** §8.3: feedback table — one row per corrected character. */
export type FeedbackRecord = FeedbackEntry;

/** §8.3: models table */
export interface ModelRecord {
  modelId: string;
  parentModelId: string | null;
  status: 'candidate' | 'canary' | 'active' | 'rolled-back' | 'archived';
  trainedAt: string;
  validationAccuracy: number;
  regressionDelta: number;
  artifactUrl: string;
}

// ─── Database Class ─────────────────────────────────────────────────────────

class AirScribeDB extends Dexie {
  feedback!: EntityTable<FeedbackRecord, 'id'>;
  models!: EntityTable<ModelRecord, 'modelId'>;

  constructor() {
    super('AirScribeDB');

    this.version(1).stores({
      strokes: 'strokeId, userId, sessionId, createdAt',
      feedback: '++id, userId, strokeId, modelId, sessionId, createdAt',
      models: 'modelId, parentModelId, status, trainedAt',
      sessions: 'sessionId, userId, startedAt',
      settings: 'userId',
    });

    // v2: drop the tables nothing ever wrote to
    this.version(2).stores({
      strokes: null,
      sessions: null,
      settings: null,
    });
  }
}

/** Singleton database instance */
export const db = new AirScribeDB();

// ─── §4.5: IndexedDB Garbage Collection ─────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * §9.1: "Feedback strokes older than 90 days are automatically purged." Called on app start.
 */
export async function purgeOldData(now: Date = new Date()): Promise<void> {
  const feedbackCutoff = new Date(now.getTime() - FEEDBACK_RETENTION_DAYS * DAY_MS);
  await db.feedback.where('createdAt').below(feedbackCutoff.toISOString()).delete();
}

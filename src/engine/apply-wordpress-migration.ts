/**
 * What a WordPress import committed here found and kept (#5770, shared/wordpress-migration). An import records its
 * batch last in its own transaction, so each post and page it names is checked against what the batch has made so far;
 * the record is no document at all once cleared, as for a project no import went into.
 */
import type { ProjectState } from '@shared/types';
import type { Op } from '@shared/ops';
import { withMigrationBatch, type MigrationItemTarget } from '@shared/wordpress-migration';
import type { OpResult } from './apply-types';
import { own } from './apply-helpers';
import { fail } from './tree';

export function wordpressMigrationOp(state: ProjectState, op: Op<'wordpressMigration.record' | 'wordpressMigration.manage'>): OpResult {
  if (op.type === 'wordpressMigration.record') {
    const { batch } = op;
    if (state.wordpressMigration?.batches.some((b) => b.id === batch.id))
      fail(`The WordPress migration record already has the import ${batch.id}.`);
    for (const item of batch.items)
      if (!targetExists(state, item.target))
        fail(`The WordPress import's ${item.key} names ${describe(item.target)}, which the project does not have.`);
    withMigrationBatch(state, structuredClone(batch));
    return {};
  }
  const doc = state.wordpressMigration;
  // Nothing recorded is nothing to put away: never an empty file.
  if (!doc) return {};
  switch (op.action) {
    case 'dismiss':
      state.wordpressMigration = { ...doc, dismissed: true };
      break;
    case 'restore': {
      const { dismissed: _dismissed, ...rest } = doc;
      state.wordpressMigration = rest;
      break;
    }
    case 'clear':
      delete state.wordpressMigration;
      break;
  }
  return {};
}

function targetExists(state: ProjectState, t: MigrationItemTarget): boolean {
  if (t.kind === 'page') return !!own(state.pages, t.pageId);
  const c = own(state.collections, t.collectionId);
  return !!c && !!own(c.entries, t.entryId);
}

const describe = (t: MigrationItemTarget) => (t.kind === 'page' ? `the page ${t.pageId}` : `the entry ${t.entryId} of ${t.collectionId}`);

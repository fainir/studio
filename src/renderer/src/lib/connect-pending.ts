/**
 * A service chosen in Import that is waiting for a collection to connect (#6235). When Import's way in connects to a
 * named service (Ghost, WordPress, Notion) but no collection can take it yet, Import sends the author to Content to make
 * one, and remembers the service: the next Connect external source… on a collection that can take it opens at that
 * service, as Import's own Connect … to Ghost… would have, rather than at the first kind of source. The choice is
 * scoped to that one action: whichever connection opens next uses it up, so a later one starts as usual.
 */
import type { ProjectState } from '@shared/types';
import type { SourceSettingsDraft } from '@shared/api';
import { collectionKind } from '@shared/collections';
import { SOURCE_ADAPTERS, freeSourceId, sourceOfCollection } from '@shared/sources';
import { getState, setState, useStore, type Modal } from '../store';

export interface PendingConnect {
  /** The opening Import was in: a choice made in one project never reaches another. */
  opening: string;
  /** The service's name, as Import named it ("Ghost"). */
  name: string;
  /** The kind of source it connects with (SOURCE_ADAPTERS). */
  adapter: string;
  /** Whether only a collection of articles takes it. */
  articles: boolean;
}

/**
 * Whether collection `id` can be connected to a source now: empty and not connected already; with `articles`, only a
 * collection whose entries are articles (a blog's posts or pages).
 */
export function canConnect(state: ProjectState, id: string, articles: boolean): boolean {
  if (!Object.hasOwn(state.collections, id)) return false;
  const c = state.collections[id];
  return (
    !Object.keys(c.entries).length &&
    c.settings.sourceId === undefined &&
    !sourceOfCollection(state, id) &&
    (!articles || collectionKind(c.settings) !== 'structured')
  );
}

/** The Source settings draft that opens a connection of `collectionId` at `name`'s kind of source. */
export function connectDraft(state: ProjectState, collectionId: string, name: string, adapter: string): SourceSettingsDraft {
  return { sourceId: freeSourceId(state, collectionId), name, adapter, collectionId, config: {} };
}

/** Remember the service Import chose, for the next connection made in Content; `null` forgets it. */
export function rememberConnect(pending: PendingConnect | null): void {
  setState({ pendingConnect: pending && Object.hasOwn(SOURCE_ADAPTERS, pending.adapter) ? pending : null });
}

/** The remembered service a connection of `collectionId` in `opening` starts at, when it can take it. */
export function pendingConnectFor(
  pending: PendingConnect | null,
  state: ProjectState | null | undefined,
  opening: string | null | undefined,
  collectionId: string
): PendingConnect | null {
  if (!pending || !state || !opening || pending.opening !== opening) return null;
  return canConnect(state, collectionId, pending.articles) ? pending : null;
}

/**
 * Open the connection of `collectionId`: at the remembered service when it can take it. Opening a new connection uses
 * the remembered service up either way, so the one after starts as usual.
 */
export function openConnect(collectionId: string, opening: string): void {
  const s = getState();
  const state = s.snapshot?.workspaceKey === opening ? s.snapshot.state : null;
  const pending = pendingConnectFor(s.pendingConnect, state, opening, collectionId);
  const draft = pending && state ? connectDraft(state, collectionId, pending.name, pending.adapter) : undefined;
  const modal: Modal = { kind: 'source-settings', collectionId, opening, ...(draft ? { draft } : {}) };
  setState({ modal });
  // Only the project open now has a choice to use up: a request from an opening since closed leaves it.
  if (state) connectionOpened(collectionId);
}

/**
 * A connection of `collectionId` opened, from Content or elsewhere (Chat): a new connection uses the remembered service
 * up, whichever service it starts at. A collection's settings for the source it has already are not a new connection,
 * so the service waits for one.
 */
export function connectionOpened(collectionId: string): void {
  const s = getState();
  if (s.pendingConnect && s.snapshot && canConnect(s.snapshot.state, collectionId, false)) setState({ pendingConnect: null });
}

/** The remembered service collection `collectionId`'s Connect action opens at, for its label. */
export function usePendingConnect(collectionId: string): PendingConnect | null {
  return useStore((s) => pendingConnectFor(s.pendingConnect, s.snapshot?.state, s.snapshot?.workspaceKey, collectionId));
}

/** What a collection's Connect action is called: at the remembered service when it opens there. */
export const connectLabel = (pending: PendingConnect | null): string =>
  pending ? `Connect to ${pending.name}…` : 'Connect external source…';

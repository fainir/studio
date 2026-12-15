/**
 * Where a part's picture is changed, when the part can't offer it as it is (#6440): a photograph that takes turns
 * with others, a logo its code makes decorative beside the name. Each picture it can come from is shown, and opens at
 * its own field in the placement's Content. Nothing is changed here, so a locked design or a shared header stays as it is.
 */
import { List } from 'lucide-react';
import type { ComponentDefinition, ElementRef, ImageValue, InstanceNode, ListItem, ProjectState } from '@shared/types';
import { isBinding, isEntryBinding } from '@shared/types';
import { contentHiddenProps } from '@shared/hidden-fields';
import { effectiveItem } from '@shared/page-teasers';
import { placementRuleFields } from '@shared/prop-rules';
import { codePartPictureSources } from '@generator/code-part-pictures';
import { AssetImage } from '../../components/AssetImage';
import { Tooltip } from '../../components/Tooltip';
import { getState, inspectorFocusRequest, setState, useStore } from '../../store';
import { missingKey } from '../ImagesPicker';
import { useDevUrl } from './styling';

/** One way to a picture: its name, its file when it has one, and the field it is changed in. */
export type PicturePlace = { label: string; assetId?: string; list?: boolean; at: { prop: string; itemId?: string; field?: string } };

/** A list with more pictures than this is opened as a whole, rather than at one of them. */
const MOST = 6;

/**
 * The fields a part's picture can come from, as its placement holds them: those with a picture, or every one while
 * none has. A list gives each of its pictures apart; one filled from a collection, or with many, is one way to the list.
 * A field the placement's Content leaves out is left out here.
 */
export function picturePlaces(state: ProjectState, def: ComponentDefinition, inst: InstanceNode, partId: string): PicturePlace[] {
  const sources = codePartPictureSources(def, partId);
  if (!sources.length) return [];
  const hidden = contentHiddenProps(state, def, inst.props, inst.variants, inst.listSources);
  const ruled = placementRuleFields(def, inst);
  const full: PicturePlace[] = [];
  const empty: PicturePlace[] = [];
  const add = (place: PicturePlace, has: boolean) => void (has ? full : empty).push(place);
  const fileOf = (v: unknown) => (v as ImageValue | null | undefined)?.assetId ?? undefined;
  const fieldOf = (v: unknown, fallback: Record<string, unknown>, field: string) =>
    [v as Record<string, unknown> | null | undefined, fallback].find((x) => x && Object.hasOwn(x, field))?.[field];
  for (const { prop, field } of sources) {
    if (hidden.includes(prop)) continue;
    const schema = def.properties[prop];
    const value = inst.props[prop] ?? ruled.fallback(prop);
    const bound = isBinding(value) || isEntryBinding(value);
    if (schema.type === 'image') {
      const assetId = bound ? undefined : fileOf(value);
      add({ label: schema.label, assetId, at: { prop } }, bound || !!assetId);
    } else if (schema.type === 'object' && field) {
      const assetId = bound ? undefined : fileOf(fieldOf(value, schema.default, field) ?? schema.fields[field].default);
      add({ label: `${schema.label} ${schema.fields[field].label.toLowerCase()}`, assetId, at: { prop, field } }, bound || !!assetId);
    } else if (schema.type === 'list' && field) {
      const whole: PicturePlace = { label: `Open ${schema.label.toLowerCase()} list`, list: true, at: { prop } };
      const connected = bound || Object.hasOwn(inst.listSources ?? {}, prop);
      const items = !connected && Array.isArray(value) ? (value as ListItem[]) : [];
      const pictured = items.flatMap((item, i) => {
        // A page list's card shows the picture of the page it links to until it has its own.
        const shown = effectiveItem(state, schema, item);
        const assetId = fileOf(Object.hasOwn(shown, field) ? shown[field] : schema.fields[field].default);
        return assetId && item.id ? [{ item, i, assetId }] : [];
      });
      const several = sources.filter((s) => s.prop === prop).length > 1;
      if (connected || !pictured.length || pictured.length > MOST) {
        // Once, however many of the list's fields hold a picture.
        if (![...full, ...empty].some((x) => x.list && x.at.prop === prop)) add(whole, connected || pictured.length > 0);
      } else
        for (const { item, i, assetId } of pictured) {
          const place = `${schema.label}, ${schema.itemLabel.toLowerCase()} ${i + 1}`;
          add(
            {
              label: several ? `${place}, ${schema.fields[field].label.toLowerCase()}` : place,
              assetId,
              at: { prop, itemId: item.id, field }
            },
            true
          );
        }
    }
  }
  return full.length ? full : empty;
}

/** The ways to a part's picture, each a button that selects its placement and opens Content at that field. */
export function PicturePlaces({
  state,
  parent,
  parentName,
  places
}: {
  state: ProjectState;
  parent: ElementRef;
  parentName: string;
  places: PicturePlace[];
}) {
  const devUrl = useDevUrl();
  const snapshot = useStore((s) => s.snapshot);
  const open = (place: PicturePlace) => {
    const opening = getState().snapshot?.workspaceKey;
    if (!opening) return;
    setState({
      selection: parent,
      inspectorFocus: inspectorFocusRequest({ opening, owner: parent.owner, nodeId: parent.nodeId, ...place.at, label: place.label })
    });
  };
  return (
    <div className="field">
      <div className="field-label">Picture</div>
      <p className="muted insp-note">
        {places.length > 1
          ? `This picture can come from more than one place in ${parentName}. Choose the one to change.`
          : `Choose the picture to change it in ${parentName}.`}
      </p>
      <div className="insp-picture-places">
        {places.map((place) => {
          const asset = place.assetId && Object.hasOwn(state.assets.assets, place.assetId) ? state.assets.assets[place.assetId] : undefined;
          return (
            <Tooltip key={JSON.stringify(place.at)} state={`Show in ${parentName}`}>
              <button className="btn btn-sm" onClick={() => open(place)}>
                {place.list ? (
                  <List />
                ) : (
                  asset &&
                  devUrl && (
                    <span className="list-editor-thumb" aria-hidden="true">
                      <AssetImage key={missingKey(snapshot, asset.id)} asset={asset} devUrl={devUrl} cover alt="" loading="lazy" />
                    </span>
                  )
                )}
                <span>{place.label}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

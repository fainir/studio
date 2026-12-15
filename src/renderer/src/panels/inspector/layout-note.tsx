/**
 * On a fixed part of a section that has a Layout choice: the section's Layout sets its arrangement, not dragging, with
 * the way to that choice (#6363). It speaks of the section only, since a Layout need not move the part picked, and names
 * the option chosen, which says for itself where it applies ("on wide screens").
 */
import type { ComponentDefinition, ElementRef, InstanceNode } from '@shared/types';
import { repeatedPartList } from '@shared/item-styles';
import { selectedVariants } from '@shared/variants';
import { showPlacementLayout } from '../../lib/open-destination';
import { useStore } from '../../store';
import { sectionHidden } from './chrome';
import { offeredDesignAxes } from './design-axes';

export function SectionLayoutNote({
  parent,
  def,
  node,
  partId
}: {
  parent: ElementRef;
  def: ComponentDefinition;
  node: InstanceNode;
  partId: string;
}) {
  const unchangeable = useStore((s) => !!s.definitionMode || !!s.snapshot?.readOnly || sectionHidden('design', s.snapshot));
  // A part shown once per item of a list is arranged with its list, and a component's own parts in its design.
  if (unchangeable || parent.owner.kind === 'component' || repeatedPartList(def, partId)) return null;
  const axis = offeredDesignAxes(def, node).find(([id]) => id === 'layout')?.[1];
  const chosen = selectedVariants(def, node.variants).layout;
  // One a property of an outer component chooses has nothing to choose here.
  const option = axis && typeof chosen === 'string' ? axis.options[chosen] : undefined;
  if (!option) return null;
  return (
    <div className="insp-arrange">
      <p className="muted insp-note">
        {node.name ?? def.name}’s arrangement is set by its Layout, now “{option.label}”.
      </p>
      <button type="button" className="link-btn" onClick={() => showPlacementLayout(parent)}>
        Show layout choices
      </button>
    </div>
  );
}

// Adds the placed props of an editor-made track to a scene builder (TrackBuilder / NeonCityBuilder):
// static colliders, models, animated parts / flame and smoke anchors, bot obstacles (browser: three.js).
import { buildPropGroup } from '../world/props/catalog.js';
import { propPlacements, propColliders, propObstacles } from './propsLayout.js';

/** @param {{track:any, physics:any, group:any, heightAt:Function, animated:any[], flareAnchors:any[], smokeAnchors:any[]}} b */
export function addPlacedProps(b) {
  const t = b.track;
  for (const c of propColliders(t, b.heightAt)) b.physics.addStaticBox(c.x, c.y, c.z, c.hx, c.hy, c.hz, c.rotY, { type: 'prop', kind: c.type });
  const built = buildPropGroup(propPlacements(t, b.heightAt));
  b.group.add(built.group);
  b.animated.push(...built.animated);
  b.flareAnchors.push(...built.flareAnchors);
  b.smokeAnchors.push(...built.smokeAnchors);
  b.propObstacles = propObstacles(t);
}

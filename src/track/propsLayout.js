// Placed props of editor-made tracks (track.json `props`): world placements, static colliders and bot
// obstacles. Pure (Node OK); the models come from src/world/props/catalog.js.
import { PROP_BY_ID } from '../world/props/catalogData.js';

const known = (track) => (track.data.props || []).filter((p) => PROP_BY_ID[p.type]);

/** @returns {{type:string, x:number, y:number, z:number, rotY:number}[]} */
export function propPlacements(track, heightAt = () => 0) {
  return known(track).map((p) => {
    const q = track.pointAt(p.u, p.offset);
    return { type: p.type, x: q.x, y: heightAt(q.x, q.z), z: q.z, rotY: track.headingAt(p.u) + (p.rot || 0) };
  });
}

/** Boxes for solid props (centre at y = hy above the ground). */
export function propColliders(track, heightAt = () => 0) {
  return propPlacements(track, heightAt).filter((p) => PROP_BY_ID[p.type].solid).map((p) => {
    const [hx, hy, hz] = PROP_BY_ID[p.type].box;
    return { type: p.type, x: p.x, y: p.y + hy, z: p.z, hx, hy, hz, rotY: p.rotY };
  });
}

/** Solid props on or next to the road (|offset| < halfWidth + 3) for the AI avoidance. */
export function propObstacles(track) {
  return known(track).filter((p) => PROP_BY_ID[p.type].solid && Math.abs(p.offset) < track.halfWidth + 3).map((p) => {
    const q = track.pointAt(p.u, p.offset);
    return { x: q.x, z: q.z, r: PROP_BY_ID[p.type].r };
  });
}

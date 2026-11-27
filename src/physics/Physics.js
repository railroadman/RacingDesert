// Thin wrapper around Rapier (SPEC.md §8.2, §15). Works in Node too.
import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

/** Collision group bits. */
export const G = { STATIC: 1, CAR: 2, DEBRIS: 4, GHOST: 8 };
/** Pack Rapier InteractionGroups: membership (high 16 bits) + filter (low 16 bits). */
export const groups = (member, filter) => (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;

export const COLLIDE = {
  STATIC: groups(G.STATIC, G.CAR | G.DEBRIS | G.GHOST),
  CAR: groups(G.CAR, G.STATIC | G.CAR | G.DEBRIS),
  DEBRIS: groups(G.DEBRIS, G.STATIC | G.CAR | G.DEBRIS),
  GHOST: groups(G.GHOST, G.STATIC),
};
/** Filters for scene queries. */
export const QUERY = {
  GROUND: groups(0xffff, G.STATIC),
  WEAPON: groups(0xffff, G.STATIC | G.CAR | G.DEBRIS),
  CARS: groups(0xffff, G.CAR),
};

let initPromise = null;
/** Must be awaited once before creating a Physics instance. */
export function initPhysics() {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

export class Physics {
  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.dt = 1 / 60;
    this.events = new RAPIER.EventQueue(true);
    /** @type {Map<number, any>} collider handle -> owner object */
    this.owners = new Map();
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this._hit = { dist: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, collider: null, owner: null };
  }

  setOwner(collider, owner) { this.owners.set(collider.handle, owner); }
  ownerOf(handle) { return this.owners.get(handle) ?? null; }

  /** Large flat static ground slab with its top at y = 0. */
  addGround(halfSize = 1500) {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfSize, 0.5, halfSize).setFriction(0.8).setCollisionGroups(COLLIDE.STATIC), body);
    this.setOwner(col, { type: 'ground' });
    return col;
  }

  /** Static oriented box (rotation about +Y). */
  addStaticBox(cx, cy, cz, hx, hy, hz, rotY = 0, owner = { type: 'wall' }, friction = 0.35) {
    const s = Math.sin(rotY / 2), c = Math.cos(rotY / 2);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz).setRotation({ x: 0, y: s, z: 0, w: c }));
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(friction).setRestitution(0.15).setCollisionGroups(COLLIDE.STATIC), body);
    this.setOwner(col, owner);
    return col;
  }

  /** Static convex hull from world-space points (Float32Array xyz...). */
  addStaticConvex(points, owner = { type: 'ramp' }) {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const desc = RAPIER.ColliderDesc.convexHull(points);
    const col = this.world.createCollider(desc.setFriction(0.8).setCollisionGroups(COLLIDE.STATIC), body);
    this.setOwner(col, owner);
    return col;
  }

  /**
   * Ray cast returning the closest hit (shared result object — copy what you need).
   * @returns {null | {dist,x,y,z,nx,ny,nz,collider,owner}}
   */
  raycast(ox, oy, oz, dx, dy, dz, maxDist, filter = QUERY.WEAPON, excludeBody = undefined) {
    const r = this._ray;
    r.origin.x = ox; r.origin.y = oy; r.origin.z = oz;
    r.dir.x = dx; r.dir.y = dy; r.dir.z = dz;
    const hit = this.world.castRayAndGetNormal(r, maxDist, true, undefined, filter, undefined, excludeBody);
    if (!hit) return null;
    const h = this._hit;
    h.dist = hit.timeOfImpact;
    h.x = ox + dx * h.dist; h.y = oy + dy * h.dist; h.z = oz + dz * h.dist;
    h.nx = hit.normal.x; h.ny = hit.normal.y; h.nz = hit.normal.z;
    h.collider = hit.collider;
    h.owner = this.ownerOf(hit.collider.handle);
    return h;
  }

  step() { this.world.step(this.events); }

  /** cb(ownerA, ownerB, started) for collision start/stop events since the last step. */
  drainCollisions(cb) {
    this.events.drainCollisionEvents((h1, h2, started) => cb(this.ownerOf(h1), this.ownerOf(h2), started));
  }

  removeBody(body) {
    for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
  }
}

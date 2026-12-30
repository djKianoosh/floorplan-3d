import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sampleTerrainHeight } from '../engine/terrain';
import {
  getActiveLevel,
  getPlanLevels,
  type CameraMode3D,
  type FloorLevel,
  type LevelSliceMode3D,
  type Opening,
  type PlinthPlan,
  type Room,
} from '../schema/plan';
import { planToSite, siteToPlan } from './terrain3d';
import {
  getLevelFflAtPoint,
  getStairHeightAtPoint,
  getVisibleLevels,
  pointInPolygon,
  type PlanBounds,
} from './wallBuilder';

interface ColliderSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfThick: number;
}

interface LevelColliders {
  levelId: string;
  minY: number;
  maxY: number;
  segments: ColliderSegment[];
}

interface DoorSpot {
  id: string;
  x: number;
  y: number;
  z: number;
}

interface CameraTransition {
  active: boolean;
  elapsed: number;
  duration: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
}

export interface Scene3DControlsCallbacks {
  onToggleDoor: (openingId: string) => void;
  onExitWalk: () => void;
}

function cubicEaseOut(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

/**
 * Manages OrbitControls, smooth cubic ease-out camera preset & fly-to-room transitions,
 * site placement transforms, and multi-level First-Person Walkthrough (WASD + stair climbing
 * + terrain following + per-level wall-segment collision sliding + E door toggle).
 */
export class Scene3DControls {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly orbit: OrbitControls;
  private readonly callbacks: Scene3DControlsCallbacks;

  private mode: CameraMode3D = 'orbit';
  private plan: PlinthPlan;
  private bounds: PlanBounds;
  private activeLevelId: string;
  private levelSlice: LevelSliceMode3D = 'all';
  private levelColliders: LevelColliders[] = [];
  private doorSpots: DoorSpot[] = [];

  private transition: CameraTransition = {
    active: false,
    elapsed: 0,
    duration: 0.55,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
  };

  // Walk mode state
  private yaw = 0;
  private pitch = 0;
  private keys = new Set<string>();
  private looking = false;
  private lookPointerId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;
  private eyeY = 1.65;

  private readonly onOrbitStart = () => {
    this.transition.active = false;
  };

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    initialPlan: PlinthPlan,
    initialBounds: PlanBounds,
    callbacks: Scene3DControlsCallbacks,
    activeLevelId?: string,
    levelSlice: LevelSliceMode3D = 'all',
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.plan = initialPlan;
    this.bounds = initialBounds;
    this.activeLevelId = activeLevelId ?? initialPlan.activeLevelId ?? getActiveLevel(initialPlan).id;
    this.levelSlice = levelSlice;
    this.callbacks = callbacks;

    this.orbit = new OrbitControls(camera, domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.085;
    this.orbit.maxPolarAngle = Math.PI * 0.485;
    this.orbit.minDistance = 1.1;
    this.orbit.maxDistance = 160;
    this.orbit.screenSpacePanning = false;
    this.orbit.addEventListener('start', this.onOrbitStart);

    this.updatePlanData(initialPlan, initialBounds, this.activeLevelId, this.levelSlice);
    this.jumpToPreset('iso');

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('dblclick', this.handleDblClick);
  }

  public updatePlanData(
    plan: PlinthPlan,
    bounds: PlanBounds,
    activeLevelId?: string,
    levelSlice?: LevelSliceMode3D,
  ): void {
    this.plan = plan;
    this.bounds = bounds;
    if (activeLevelId !== undefined) {
      this.activeLevelId = activeLevelId;
    } else if (plan.activeLevelId) {
      this.activeLevelId = plan.activeLevelId;
    }
    if (levelSlice !== undefined) {
      this.levelSlice = levelSlice;
    }
    this.rebuildColliders();
  }

  public setOrbitEnabled(enabled: boolean): void {
    if (this.mode === 'orbit') {
      this.orbit.enabled = enabled;
    } else {
      this.orbit.enabled = false;
    }
  }

  public setMode(nextMode: CameraMode3D): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;
    this.keys.clear();
    this.looking = false;
    this.lookPointerId = null;

    if (nextMode === 'walk') {
      this.transition.active = false;
      this.orbit.enabled = false;
      this.enterWalkPosition();
    } else {
      if (document.pointerLockElement === this.domElement) {
        document.exitPointerLock?.();
      }
      this.orbit.enabled = true;
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      const target = this.camera.position.clone().addScaledVector(dir, 3.2);
      const padElev = this.plan.site?.placement.padElevationM ?? 0;
      target.y = Math.max(padElev - 5, Math.min(padElev + 20, target.y));
      this.orbit.target.copy(target);
      this.orbit.update();
    }
  }

  public jumpToPreset(preset: 'iso' | 'top' | 'reset'): void {
    const { pos, target } = this.computePresetPose(preset);
    this.camera.position.copy(pos);
    this.orbit.target.copy(target);
    this.orbit.update();
  }

  public animatePreset(preset: 'iso' | 'top' | 'reset'): void {
    const { pos, target } = this.computePresetPose(preset);
    this.startTransition(pos, target, 0.55);
  }

  public flyToRoom(roomId: string, levelId?: string): void {
    const levels = getPlanLevels(this.plan);
    const preferredId = levelId ?? this.activeLevelId;

    let foundLevel: FloorLevel | undefined;
    let foundRoom: Room | undefined;

    const preferredLvl = levels.find((l) => l.id === preferredId);
    if (preferredLvl) {
      const r = preferredLvl.rooms.find((rm) => rm.id === roomId);
      if (r) {
        foundLevel = preferredLvl;
        foundRoom = r;
      }
    }

    if (!foundRoom) {
      for (const lvl of levels) {
        const r = lvl.rooms.find((rm) => rm.id === roomId);
        if (r) {
          foundLevel = lvl;
          foundRoom = r;
          break;
        }
      }
    }

    if (!foundRoom || !foundLevel || foundRoom.polygon.length < 3) {
      this.animatePreset('iso');
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let sumX = 0;
    let sumZ = 0;

    for (const p of foundRoom.polygon) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
      sumX += p[0];
      sumZ += p[1];
    }

    const cx = sumX / foundRoom.polygon.length;
    const cz = sumZ / foundRoom.polygon.length;
    const [wx, wz] = planToSite(cx, cz, this.plan.site?.placement);
    const padElev = this.plan.site?.placement.padElevationM ?? 0;
    const floorY = padElev + foundLevel.elevationM + foundRoom.fflOffsetM;

    const roomSpan = Math.max(2.2, Math.hypot(maxX - minX, maxZ - minZ));
    const dist = Math.max(3.6, roomSpan * 1.18);

    const target = new THREE.Vector3(wx, floorY + 0.65, wz);
    const pos = new THREE.Vector3(
      wx - dist * 0.55,
      floorY + dist * 0.72,
      wz + dist * 0.68,
    );
    this.startTransition(pos, target, 0.6);
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));

    if (this.mode === 'orbit') {
      if (this.transition.active) {
        this.transition.elapsed += clampedDt;
        const progress = Math.min(1, this.transition.elapsed / this.transition.duration);
        const eased = cubicEaseOut(progress);
        this.camera.position.lerpVectors(
          this.transition.startPos,
          this.transition.endPos,
          eased,
        );
        this.orbit.target.lerpVectors(
          this.transition.startTarget,
          this.transition.endTarget,
          eased,
        );
        if (progress >= 1) {
          this.transition.active = false;
        }
      }
      this.orbit.update();
      return;
    }

    this.updateWalk(clampedDt);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('dblclick', this.handleDblClick);
    this.orbit.removeEventListener('start', this.onOrbitStart);
    this.orbit.dispose();
  }

  private computePresetPose(preset: 'iso' | 'top' | 'reset'): {
    pos: THREE.Vector3;
    target: THREE.Vector3;
  } {
    const { centerX, centerZ, radius } = this.bounds;
    const [wx, wz] = planToSite(centerX, centerZ, this.plan.site?.placement);
    const padElev = this.plan.site?.placement.padElevationM ?? 0;

    const visible = getVisibleLevels(this.plan, this.activeLevelId, this.levelSlice);
    const minElev = visible.length > 0 ? visible[0]!.elevationM : 0;
    const maxElev = visible.length > 0 ? visible[visible.length - 1]!.elevationM : 0;
    const midLevelY = padElev + (minElev + maxElev) * 0.5;
    const dist = Math.max(6.5, radius * 1.95 + (maxElev - minElev) * 0.65);

    if (preset === 'top') {
      return {
        target: new THREE.Vector3(wx, midLevelY, wz),
        pos: new THREE.Vector3(wx, midLevelY + dist * 1.35, wz + 0.08),
      };
    }

    return {
      target: new THREE.Vector3(wx, midLevelY + 0.75, wz),
      pos: new THREE.Vector3(
        wx - dist * 0.64,
        midLevelY + dist * 0.74,
        wz + dist * 0.82,
      ),
    };
  }

  private startTransition(
    endPos: THREE.Vector3,
    endTarget: THREE.Vector3,
    duration: number,
  ): void {
    this.transition.active = true;
    this.transition.elapsed = 0;
    this.transition.duration = duration;
    this.transition.startPos.copy(this.camera.position);
    this.transition.endPos.copy(endPos);
    this.transition.startTarget.copy(this.orbit.target);
    this.transition.endTarget.copy(endTarget);
  }

  private enterWalkPosition(): void {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);

    const placement = this.plan.site?.placement;
    const padElev = placement?.padElevationM ?? 0;
    const visible = getVisibleLevels(this.plan, this.activeLevelId, this.levelSlice);
    const activeLvl =
      visible.find((l) => l.id === this.activeLevelId) ??
      visible[0] ??
      getActiveLevel(this.plan);

    let px = this.camera.position.x;
    let pz = this.camera.position.z;
    const [lx, lz] = siteToPlan(px, pz, placement);
    const insideActiveRoom = activeLvl.rooms.some(
      (r) => r.polygon.length >= 3 && pointInPolygon(lx, lz, r.polygon),
    );
    const [worldCenterX, worldCenterZ] = planToSite(
      this.bounds.centerX,
      this.bounds.centerZ,
      placement,
    );

    let initialFootY = padElev + activeLvl.elevationM;

    if (
      this.camera.position.y > padElev + activeLvl.elevationM + 4.2 ||
      !insideActiveRoom
    ) {
      const startRoom: Room | undefined =
        activeLvl.rooms.find((r) => r.zone !== 'exterior' && r.polygon.length >= 3) ??
        activeLvl.rooms[0];
      if (startRoom && startRoom.polygon.length >= 3) {
        let sx = 0;
        let sz = 0;
        for (const p of startRoom.polygon) {
          sx += p[0];
          sz += p[1];
        }
        const rcx = sx / startRoom.polygon.length;
        const rcz = sz / startRoom.polygon.length;
        [px, pz] = planToSite(rcx, rcz, placement);
        initialFootY = padElev + activeLvl.elevationM + startRoom.fflOffsetM;
      } else {
        px = worldCenterX;
        pz = worldCenterZ;
        initialFootY = padElev + activeLvl.elevationM + getLevelFflAtPoint(activeLvl, this.bounds.centerX, this.bounds.centerZ);
      }

      this.yaw = Math.atan2(-(worldCenterX - px), -(worldCenterZ - pz));
      if (Math.abs(px - worldCenterX) < 0.05 && Math.abs(pz - worldCenterZ) < 0.05) {
        this.yaw = 0;
      }
      this.pitch = -0.04;
    } else {
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.max(
        -0.6,
        Math.min(0.6, Math.asin(Math.max(-0.95, Math.min(0.95, dir.y)))),
      );
      initialFootY = this.computeWalkGroundY(px, pz, padElev + activeLvl.elevationM);
    }

    this.eyeY = initialFootY + 1.65;
    this.camera.position.set(px, this.eyeY, pz);
    this.applyCameraEuler();
  }

  private applyCameraEuler(): void {
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.rotation.z = 0;
  }

  private rebuildColliders(): void {
    const levelColliders: LevelColliders[] = [];
    const doorSpots: DoorSpot[] = [];

    const placement = this.plan.site?.placement;
    const padElev = placement?.padElevationM ?? 0;
    const visible = getVisibleLevels(this.plan, this.activeLevelId, this.levelSlice);

    for (const lvl of visible) {
      const segments: ColliderSegment[] = [];
      const storyH = lvl.storyHeightM || this.plan.meta.ceilingHeightM + 0.24;

      for (const wall of lvl.walls) {
        const dx = wall.end[0] - wall.start[0];
        const dz = wall.end[1] - wall.start[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;

        const ux = dx / len;
        const uz = dz / len;
        const halfThick = wall.thicknessM * 0.5;
        const wallBase = wall.baseElevationM ?? 0;

        const wallOps = lvl.openings
          .filter((o) => o.wallId === wall.id)
          .sort((a, b) => a.offsetM - b.offsetM);

        for (const op of wallOps) {
          if (op.kind === 'door' || op.kind === 'sliding-door') {
            const midU = Math.min(len, op.offsetM + op.widthM * 0.5);
            const [wx, wz] = planToSite(
              wall.start[0] + ux * midU,
              wall.start[1] + uz * midU,
              placement,
            );
            doorSpots.push({
              id: op.id,
              x: wx,
              y: padElev + lvl.elevationM + wallBase + 1.0,
              z: wz,
            });
          }
        }

        // Subtract open doors & archways from solid collision segments
        const passableOps: Opening[] = wallOps.filter(
          (o) =>
            o.sillHeightM <= 0.4 &&
            o.sillHeightM + o.heightM >= 1.5 &&
            (o.kind === 'archway' ||
              ((o.kind === 'door' || o.kind === 'sliding-door') && o.openRatio >= 0.35)),
        );

        let cursor = 0;
        for (const op of passableOps) {
          const s = Math.max(cursor, Math.min(len, op.offsetM));
          const e = Math.max(s, Math.min(len, op.offsetM + op.widthM));
          if (s - cursor > 0.02) {
            const [ax, az] = planToSite(
              wall.start[0] + ux * cursor,
              wall.start[1] + uz * cursor,
              placement,
            );
            const [bx, bz] = planToSite(
              wall.start[0] + ux * s,
              wall.start[1] + uz * s,
              placement,
            );
            segments.push({ ax, az, bx, bz, halfThick });
          }
          cursor = Math.max(cursor, e);
        }

        if (len - cursor > 0.02) {
          const [ax, az] = planToSite(
            wall.start[0] + ux * cursor,
            wall.start[1] + uz * cursor,
            placement,
          );
          const [bx, bz] = planToSite(wall.end[0], wall.end[1], placement);
          segments.push({ ax, az, bx, bz, halfThick });
        }
      }

      levelColliders.push({
        levelId: lvl.id,
        minY: padElev + lvl.elevationM - 0.45,
        maxY: padElev + lvl.elevationM + storyH - 0.35,
        segments,
      });
    }

    this.levelColliders = levelColliders;
    this.doorSpots = doorSpots;
  }

  private computeWalkGroundY(wx: number, wz: number, currentFootY: number): number {
    const placement = this.plan.site?.placement;
    const padElev = placement?.padElevationM ?? 0;
    const [lx, lz] = siteToPlan(wx, wz, placement);
    const visible = getVisibleLevels(this.plan, this.activeLevelId, this.levelSlice);

    // 1. Check stairs across visible levels so walker climbs smoothly between floors
    let bestStairY: number | null = null;
    let bestStairDiff = Infinity;

    for (const lvl of visible) {
      for (const stair of lvl.stairs ?? []) {
        const localH = getStairHeightAtPoint(stair, lx, lz);
        if (localH === null) continue;
        const worldStairY = padElev + lvl.elevationM + localH;
        const diff = Math.abs(worldStairY - currentFootY);
        if (diff <= 1.35 && diff < bestStairDiff) {
          bestStairDiff = diff;
          bestStairY = worldStairY;
        }
      }
    }
    if (bestStairY !== null) return bestStairY;

    // 2. Inside a building level room (respecting FloorVoids)
    let bestFloorY: number | null = null;
    let bestFloorDiff = Infinity;

    for (const lvl of visible) {
      const inVoid = (lvl.voids ?? []).some(
        (v) => v.polygon.length >= 3 && pointInPolygon(lx, lz, v.polygon),
      );
      if (inVoid) continue;

      for (const room of lvl.rooms) {
        if (room.polygon.length >= 3 && pointInPolygon(lx, lz, room.polygon)) {
          const floorY = padElev + lvl.elevationM + room.fflOffsetM;
          // Prefer floors at or below head-height rather than snapping up through ceiling
          if (floorY <= currentFootY + 1.2) {
            const diff = Math.abs(floorY - currentFootY);
            if (diff < bestFloorDiff) {
              bestFloorDiff = diff;
              bestFloorY = floorY;
            }
          }
        }
      }
    }
    if (bestFloorY !== null) return bestFloorY;

    // 3. Outside all room polygons: follow sculpted site terrain if present
    if (this.plan.site) {
      const terrainY = sampleTerrainHeight(this.plan.site, wx, wz);
      if (terrainY !== null && Number.isFinite(terrainY)) {
        return terrainY;
      }
    }

    const lowestElev = visible[0]?.elevationM ?? 0;
    return padElev + lowestElev;
  }

  private updateWalk(dt: number): void {
    let forwardInput = 0;
    let strafeInput = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafeInput += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafeInput -= 1;

    let px = this.camera.position.x;
    let pz = this.camera.position.z;
    const currentFootY = this.eyeY - 1.65;

    if (forwardInput !== 0 || strafeInput !== 0) {
      const len = Math.hypot(forwardInput, strafeInput);
      const nf = forwardInput / len;
      const ns = strafeInput / len;
      const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const speed = sprint ? 6.8 : 3.9;

      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      px += (fwdX * nf + rightX * ns) * speed * dt;
      pz += (fwdZ * nf + rightZ * ns) * speed * dt;

      // Resolve circle-vs-wall-segment collision sliding on matching elevation level(s)
      const playerRadius = 0.24;
      const activeColliders = this.levelColliders.filter(
        (lc) => currentFootY >= lc.minY && currentFootY <= lc.maxY,
      );

      for (let pass = 0; pass < 3; pass++) {
        for (const lc of activeColliders) {
          for (const seg of lc.segments) {
            const abx = seg.bx - seg.ax;
            const abz = seg.bz - seg.az;
            const abLenSq = abx * abx + abz * abz;
            if (abLenSq < 1e-6) continue;
            const t = Math.max(
              0,
              Math.min(1, ((px - seg.ax) * abx + (pz - seg.az) * abz) / abLenSq),
            );
            const cx = seg.ax + abx * t;
            const cz = seg.az + abz * t;
            const dx = px - cx;
            const dz = pz - cz;
            const dist = Math.hypot(dx, dz);
            const minDist = playerRadius + seg.halfThick;

            if (dist < minDist) {
              if (dist > 1e-5) {
                const push = minDist - dist;
                px += (dx / dist) * push;
                pz += (dz / dist) * push;
              } else {
                const abLen = Math.sqrt(abLenSq);
                px += (-abz / abLen) * minDist;
                pz += (abx / abLen) * minDist;
              }
            }
          }
        }
      }
    }

    const targetEyeY = this.computeWalkGroundY(px, pz, currentFootY) + 1.65;
    this.eyeY += (targetEyeY - this.eyeY) * Math.min(1, dt * 12);
    this.camera.position.set(px, this.eyeY, pz);
    this.applyCameraEuler();
  }

  private toggleNearestDoor(): void {
    const px = this.camera.position.x;
    const py = this.camera.position.y - 0.65;
    const pz = this.camera.position.z;
    let bestId: string | null = null;
    let bestDist = 2.6;

    for (const spot of this.doorSpots) {
      if (Math.abs(spot.y - py) > 1.8) continue;
      const dist = Math.hypot(spot.x - px, spot.z - pz);
      if (dist <= bestDist) {
        bestDist = dist;
        bestId = spot.id;
      }
    }

    if (bestId) {
      this.callbacks.onToggleDoor(bestId);
    }
  }

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    if (this.mode !== 'walk') return;
    if (isEditableTarget(e.target)) return;

    if (e.code === 'Escape') {
      if (document.pointerLockElement !== this.domElement) {
        e.preventDefault();
        this.callbacks.onExitWalk();
      }
      return;
    }

    if (e.code === 'KeyE' && !e.repeat) {
      e.preventDefault();
      this.toggleNearestDoor();
      return;
    }

    if (
      e.code === 'KeyW' ||
      e.code === 'KeyA' ||
      e.code === 'KeyS' ||
      e.code === 'KeyD' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'ShiftLeft' ||
      e.code === 'ShiftRight'
    ) {
      this.keys.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handleWindowBlur = () => {
    this.keys.clear();
    this.looking = false;
    this.lookPointerId = null;
  };

  private readonly handlePointerDown = (e: PointerEvent) => {
    if (this.mode !== 'walk' || e.button !== 0) return;
    this.looking = true;
    this.lookPointerId = e.pointerId;
    this.lastLookX = e.clientX;
    this.lastLookY = e.clientY;
  };

  private readonly handlePointerMove = (e: PointerEvent) => {
    if (this.mode !== 'walk') return;

    let dx = 0;
    let dy = 0;
    if (document.pointerLockElement === this.domElement) {
      dx = e.movementX;
      dy = e.movementY;
    } else if (this.looking && e.pointerId === this.lookPointerId) {
      dx = e.clientX - this.lastLookX;
      dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
    } else {
      return;
    }

    const sensitivity = 0.0034;
    this.yaw -= dx * sensitivity;
    this.pitch = Math.max(
      -Math.PI * 0.44,
      Math.min(Math.PI * 0.44, this.pitch - dy * sensitivity),
    );
    this.applyCameraEuler();
  };

  private readonly handlePointerUp = (e: PointerEvent) => {
    if (e.pointerId === this.lookPointerId) {
      this.looking = false;
      this.lookPointerId = null;
    }
  };

  private readonly handleDblClick = () => {
    if (this.mode !== 'walk') return;
    try {
      this.domElement.requestPointerLock?.();
    } catch {
      // Safe fallback: drag-to-look continues working inside iframes/headless browsers
    }
  };
}

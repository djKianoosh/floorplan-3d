import React, { useEffect, useRef, useState } from 'react';
import { Box } from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  getPlanLevels,
  type BuildingPlacement,
  type LevelSliceMode3D,
  type PlinthPlan,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { Scene3DControls } from './controls3d';
import { FurnitureManager } from './furniture3d';
import {
  buildFoundationSkirt,
  buildTerrain3D,
  computeTerrainSignature,
  planToSite,
} from './terrain3d';
import { disposeTextures } from './textures3d';
import {
  buildArchitecture,
  computeArchitectureSignature,
  disposeObject3D,
  getLevelFflAtPoint,
  getVisibleLevels,
  type BuiltArchitecture,
} from './wallBuilder';

interface DragState {
  furnitureId: string;
  plane: THREE.Plane;
  offsetX: number;
  offsetZ: number;
  moved: boolean;
}

interface DownCandidate {
  pointerId: number;
  x: number;
  y: number;
  hitFurnitureId: string | null;
  hitStairId: string | null;
  hitOpeningId: string | null;
  hitLevelId: string | null;
}

function findUserDataString(
  obj: THREE.Object3D | null,
  key: 'furnitureId' | 'stairId' | 'openingId' | 'levelId',
): string | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const val = cur.userData?.[key];
    if (typeof val === 'string' && val.length > 0) return val;
    cur = cur.parent;
  }
  return null;
}

function lerpColorStops(
  stops: Array<{ hour: number; color: THREE.Color }>,
  hour: number,
  out: THREE.Color,
): THREE.Color {
  if (stops.length === 0) return out;
  if (hour <= stops[0]!.hour) return out.copy(stops[0]!.color);
  const last = stops[stops.length - 1]!;
  if (hour >= last.hour) return out.copy(last.color);

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (hour >= a.hour && hour <= b.hour) {
      const t = (hour - a.hour) / Math.max(0.001, b.hour - a.hour);
      return out.copy(a.color).lerp(b.color, t);
    }
  }
  return out;
}

const SKY_STOPS = [
  { hour: 6.0, color: new THREE.Color('#c7d5e2') },
  { hour: 8.5, color: new THREE.Color('#e2eaf1') },
  { hour: 13.0, color: new THREE.Color('#edf1f5') },
  { hour: 17.5, color: new THREE.Color('#e9dcd0') },
  { hour: 19.2, color: new THREE.Color('#5a6b82') },
  { hour: 21.0, color: new THREE.Color('#18202c') },
];

const SUN_STOPS = [
  { hour: 6.0, color: new THREE.Color('#ffaf73') },
  { hour: 9.0, color: new THREE.Color('#fff2dc') },
  { hour: 13.5, color: new THREE.Color('#fffaf0') },
  { hour: 17.8, color: new THREE.Color('#ffaa62') },
  { hour: 19.5, color: new THREE.Color('#809bc7') },
  { hour: 21.0, color: new THREE.Color('#6884b5') },
];

const SITE_STOPS = [
  { hour: 6.0, color: new THREE.Color('#dbd8cf') },
  { hour: 9.0, color: new THREE.Color('#e9e6de') },
  { hour: 17.5, color: new THREE.Color('#e5e0d6') },
  { hour: 19.4, color: new THREE.Color('#3b4554') },
  { hour: 21.0, color: new THREE.Color('#1e2633') },
];

function computeRoomFillPositions(
  plan: PlinthPlan,
  activeLevelId: string,
  levelSlice: LevelSliceMode3D,
): Array<{ x: number; y: number; z: number }> {
  const pts: Array<{ x: number; y: number; z: number }> = [];
  const visible = getVisibleLevels(plan, activeLevelId, levelSlice);
  const placement = plan.site?.placement;
  const padElev = placement?.padElevationM ?? 0;

  for (const lvl of visible) {
    const storyH = lvl.storyHeightM || plan.meta.ceilingHeightM + 0.24;
    const ceilingOffset = Math.max(1.8, storyH - (lvl.slabThicknessM ?? 0.24) - 0.35);

    for (const room of lvl.rooms) {
      if (room.zone === 'exterior' || room.polygon.length < 3) continue;
      let sx = 0;
      let sz = 0;
      for (const p of room.polygon) {
        sx += p[0];
        sz += p[1];
      }
      const lx = sx / room.polygon.length;
      const lz = sz / room.polygon.length;
      const [wx, wz] = planToSite(lx, lz, placement);
      pts.push({
        x: wx,
        y: padElev + lvl.elevationM + room.fflOffsetM + ceilingOffset,
        z: wz,
      });
      if (pts.length >= 8) return pts;
    }
  }
  return pts;
}

function applyBuildingPlacement(
  buildingGroup: THREE.Group,
  placement?: BuildingPlacement,
): void {
  if (placement) {
    buildingGroup.position.set(
      placement.offsetX,
      placement.padElevationM,
      placement.offsetY,
    );
    buildingGroup.rotation.y = -THREE.MathUtils.degToRad(placement.rotationDeg);
  } else {
    buildingGroup.position.set(0, 0, 0);
    buildingGroup.rotation.y = 0;
  }
  buildingGroup.updateMatrixWorld(true);
}

function computeSkirtSignature(
  plan: PlinthPlan,
  showTerrain: boolean,
): string {
  const site = plan.site;
  if (!site || !showTerrain) return 'off';
  const levels = getPlanLevels(plan);
  const lowest = levels[0];
  if (!lowest) return 'empty';
  const p = site.placement;
  const wallsSig = lowest.walls
    .map(
      (w) =>
        `${w.id}:${w.start[0].toFixed(2)},${w.start[1].toFixed(2)}-${w.end[0].toFixed(2)},${w.end[1].toFixed(2)}:${w.exterior ? 1 : 0}:${w.baseElevationM ?? ''}`,
    )
    .join('|');
  const roomsSig = lowest.rooms
    .map(
      (r) =>
        `${r.id}:${r.fflOffsetM.toFixed(2)}:${r.polygon.map((pt) => `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(';')}`,
    )
    .join('|');
  return [
    site.id,
    lowest.id,
    lowest.elevationM.toFixed(3),
    lowest.slabThicknessM.toFixed(3),
    `${p.offsetX.toFixed(3)},${p.offsetY.toFixed(3)},${p.rotationDeg.toFixed(2)},${p.padElevationM.toFixed(3)}`,
    wallsSig,
    roomsSig,
  ].join('||');
}

export const Scene3D: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>('default');
  const cursorRef = useRef<string>('default');
  const updateCursor = (next: string) => {
    if (cursorRef.current !== next) {
      cursorRef.current = next;
      setCursorStyle(next);
    }
  };

  const plan = usePlinthStore((s) => s.plan);
  const activeLevelId = usePlinthStore((s) => s.activeLevelId);
  const selection = usePlinthStore((s) => s.selection);
  const showFurniture = usePlinthStore((s) => s.layers.furniture);
  const camera3d = usePlinthStore((s) => s.camera3d);
  const screenshotNonce = usePlinthStore((s) => s.screenshotNonce);

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: Scene3DControls;
    buildingGroup: THREE.Group;
    furnitureManager: FurnitureManager;
    architecture: BuiltArchitecture | null;
    archSig: string;
    terrainGroup: THREE.Group | null;
    terrainSig: string;
    skirtGroup: THREE.Group | null;
    skirtSig: string;
    sunLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    interiorLightsGroup: THREE.Group;
    pmremEnv: THREE.WebGLRenderTarget;
    roomEnv: RoomEnvironment;
    lastPlanId: string;
    lastPresetNonce: number;
    lastScreenshotNonce: number;
    syncLighting: (
      hour: number,
      nightLights: boolean,
      currentPlan: PlinthPlan,
      currentActiveLevelId: string,
      levelSlice: LevelSliceMode3D,
      showTerrain: boolean,
    ) => void;
  } | null>(null);

  // Initialize Three.js engine once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL rendering context could not be initialized in this browser.');
      return;
    }

    const canvas = renderer.domElement;
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL graphics context was lost. Reload or reopen 3D view to restore.');
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.appendChild(canvas);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    const skyColor = new THREE.Color('#eaeef2');
    scene.background = skyColor;
    scene.fog = new THREE.FogExp2(skyColor.getHex(), 0.0072);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const pmremEnv = pmremGenerator.fromScene(roomEnv, 0.04);
    pmremGenerator.dispose();
    scene.environment = pmremEnv.texture;
    scene.environmentIntensity = 0.52;

    const camera = new THREE.PerspectiveCamera(50, width / height, 0.08, 260);

    const hemiLight = new THREE.HemisphereLight('#eef4ff', '#d4cdc0', 0.65);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#fff8ee', 1.85);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.022;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const fillLight = new THREE.DirectionalLight('#d8e4f5', 0.35);
    fillLight.position.set(-14, 12, -14);
    scene.add(fillLight);

    const interiorLightsGroup = new THREE.Group();
    interiorLightsGroup.name = 'plinth-interior-lights';
    scene.add(interiorLightsGroup);

    // Building container transforms architecture + furniture together at 60fps when site.placement changes
    const buildingGroup = new THREE.Group();
    buildingGroup.name = 'plinth-building';
    scene.add(buildingGroup);

    const furnitureManager = new FurnitureManager();
    buildingGroup.add(furnitureManager.root);

    const initialState = usePlinthStore.getState();
    applyBuildingPlacement(buildingGroup, initialState.plan.site?.placement);

    const initialArchSig = computeArchitectureSignature(
      initialState.plan,
      initialState.camera3d.wallMode,
      initialState.selection,
      initialState.activeLevelId,
      initialState.camera3d.levelSlice,
    );
    const initialArch = buildArchitecture(
      initialState.plan,
      initialState.camera3d.wallMode,
      initialState.selection,
      undefined,
      initialState.activeLevelId,
      initialState.camera3d.levelSlice,
    );
    buildingGroup.add(initialArch.group);

    const initialIsDusk =
      initialState.camera3d.timeOfDay >= 18.5 || initialState.camera3d.timeOfDay <= 6.5;
    const initialTerrainVisible = Boolean(
      initialState.plan.site && initialState.camera3d.showTerrain,
    );
    initialArch.siteMesh.visible = !initialTerrainVisible;
    initialArch.plinthMesh.visible = !initialTerrainVisible;

    const initialTerrainSig = computeTerrainSignature(
      initialState.plan,
      initialState.plan.site,
      initialIsDusk,
      initialState.camera3d.showTerrain,
    );
    let initialTerrainGroup: THREE.Group | null = null;
    if (initialState.plan.site && initialState.camera3d.showTerrain) {
      initialTerrainGroup = buildTerrain3D(
        initialState.plan,
        initialState.plan.site,
        initialIsDusk,
      );
      scene.add(initialTerrainGroup);
    }

    const initialSkirtSig = computeSkirtSignature(
      initialState.plan,
      initialState.camera3d.showTerrain,
    );
    let initialSkirtGroup: THREE.Group | null = null;
    if (initialState.plan.site && initialState.camera3d.showTerrain) {
      initialSkirtGroup = buildFoundationSkirt(initialState.plan, initialState.plan.site);
      scene.add(initialSkirtGroup);
    }

    furnitureManager.sync(
      initialState.plan,
      initialState.selection,
      initialState.layers.furniture,
      initialState.activeLevelId,
      initialState.camera3d.levelSlice,
    );

    const controls = new Scene3DControls(
      camera,
      canvas,
      initialState.plan,
      initialArch.bounds,
      {
        onToggleDoor: (openingId) => usePlinthStore.getState().toggleOpeningOpen(openingId),
        onExitWalk: () => usePlinthStore.getState().setCamera3d({ mode: 'orbit' }),
      },
      initialState.activeLevelId,
      initialState.camera3d.levelSlice,
    );
    controls.setMode(initialState.camera3d.mode);

    const tmpSky = new THREE.Color();
    const tmpSun = new THREE.Color();
    const tmpSite = new THREE.Color();
    let lastInteriorSig = '';

    const syncLighting = (
      hour: number,
      nightLights: boolean,
      currentPlan: PlinthPlan,
      currentActiveLevelId: string,
      levelSlice: LevelSliceMode3D,
      showTerrain: boolean,
    ) => {
      const h = Math.max(6, Math.min(21, hour));
      const arch = engineRef.current?.architecture;
      const bounds = arch?.bounds ?? initialArch.bounds;
      const placement = currentPlan.site?.placement;
      const padElev = placement?.padElevationM ?? 0;
      const [worldCx, worldCz] = planToSite(bounds.centerX, bounds.centerZ, placement);

      const dayT = (h - 6) / 15;
      const azimuth = THREE.MathUtils.lerp(-Math.PI * 0.44, Math.PI * 0.44, dayT);
      const elevCurve = Math.sin(Math.max(0.05, Math.min(0.95, dayT)) * Math.PI);
      const elevation = THREE.MathUtils.lerp(0.18, 1.08, elevCurve);
      const sunDist = Math.max(22, bounds.radius * 2.8);

      const sx = worldCx + Math.sin(azimuth) * Math.cos(elevation) * sunDist;
      const sy = padElev + Math.max(5.0, Math.sin(elevation) * sunDist);
      const sz = worldCz + Math.cos(azimuth) * Math.cos(elevation) * sunDist;

      sunLight.position.set(sx, sy, sz);
      sunLight.target.position.set(worldCx, padElev, worldCz);
      sunLight.target.updateMatrixWorld();

      const hasTerrain = Boolean(currentPlan.site && showTerrain);
      const shadowHalf = hasTerrain
        ? Math.max(18, bounds.radius * 2.1)
        : Math.max(8, bounds.radius * 1.45);
      sunLight.shadow.camera.left = -shadowHalf;
      sunLight.shadow.camera.right = shadowHalf;
      sunLight.shadow.camera.top = shadowHalf;
      sunLight.shadow.camera.bottom = -shadowHalf;
      sunLight.shadow.camera.near = 1;
      sunLight.shadow.camera.far = sunDist * 3.0;
      sunLight.shadow.camera.updateProjectionMatrix();

      lerpColorStops(SKY_STOPS, h, tmpSky);
      lerpColorStops(SUN_STOPS, h, tmpSun);
      lerpColorStops(SITE_STOPS, h, tmpSite);

      const duskFactor = h >= 18.5 ? Math.min(1, (h - 18.5) / 2.0) : 0;
      const sunIntensity =
        THREE.MathUtils.lerp(2.05, 0.35, duskFactor) * (0.55 + 0.45 * elevCurve);
      sunLight.color.copy(tmpSun);
      sunLight.intensity = sunIntensity;

      hemiLight.intensity = THREE.MathUtils.lerp(0.72, 0.3, duskFactor);
      fillLight.intensity = THREE.MathUtils.lerp(0.36, 0.16, duskFactor);
      scene.environmentIntensity = THREE.MathUtils.lerp(0.54, 0.22, duskFactor);

      if (scene.background instanceof THREE.Color) {
        scene.background.copy(tmpSky);
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(tmpSky);
        scene.fog.density = hasTerrain
          ? THREE.MathUtils.lerp(0.0042, 0.0095, duskFactor)
          : THREE.MathUtils.lerp(0.0075, 0.015, duskFactor);
      }

      if (arch) {
        arch.siteMaterial.color.copy(tmpSite);
      }

      const interiorActive = nightLights || h >= 18.5 || h <= 6.5;
      furnitureManager.setNightLighting(interiorActive);

      const spots = interiorActive
        ? computeRoomFillPositions(currentPlan, currentActiveLevelId, levelSlice)
        : [];
      const interiorSig = `${interiorActive ? 1 : 0}|${spots.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).join(';')}`;
      if (interiorSig !== lastInteriorSig) {
        lastInteriorSig = interiorSig;
        while (interiorLightsGroup.children.length > 0) {
          const child = interiorLightsGroup.children[0]!;
          interiorLightsGroup.remove(child);
          if (child instanceof THREE.Light) child.dispose();
        }
        for (const pt of spots) {
          const pl = new THREE.PointLight('#ffd49e', 1.55, 9.5, 1.7);
          pl.position.set(pt.x, pt.y, pt.z);
          interiorLightsGroup.add(pl);
        }
      }
    };

    engineRef.current = {
      renderer,
      scene,
      camera,
      controls,
      buildingGroup,
      furnitureManager,
      architecture: initialArch,
      archSig: initialArchSig,
      terrainGroup: initialTerrainGroup,
      terrainSig: initialTerrainSig,
      skirtGroup: initialSkirtGroup,
      skirtSig: initialSkirtSig,
      sunLight,
      fillLight,
      hemiLight,
      interiorLightsGroup,
      pmremEnv,
      roomEnv,
      lastPlanId: initialState.plan.meta.id,
      lastPresetNonce: initialState.camera3d.presetNonce,
      lastScreenshotNonce: initialState.screenshotNonce,
      syncLighting,
    };

    syncLighting(
      initialState.camera3d.timeOfDay,
      initialState.camera3d.nightLights,
      initialState.plan,
      initialState.activeLevelId,
      initialState.camera3d.levelSlice,
      initialState.camera3d.showTerrain,
    );

    // Raycast interaction in orbit mode (multi-level furniture select/drag, stair select, door toggle)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const hitVec = new THREE.Vector3();
    let dragState: DragState | null = null;
    let downCandidate: DownCandidate | null = null;

    const toNdc = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    };

    const raycastScene = (clientX: number, clientY: number) => {
      toNdc(clientX, clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      const targets: THREE.Object3D[] = [buildingGroup];
      const hits = raycaster.intersectObjects(targets, true);

      for (const hit of hits) {
        const furnId = findUserDataString(hit.object, 'furnitureId');
        if (furnId) {
          return {
            furnitureId: furnId,
            stairId: null,
            openingId: null,
            levelId: findUserDataString(hit.object, 'levelId'),
          };
        }
        const stairId = findUserDataString(hit.object, 'stairId');
        if (stairId) {
          return {
            furnitureId: null,
            stairId,
            openingId: null,
            levelId: findUserDataString(hit.object, 'levelId'),
          };
        }
        const opId = findUserDataString(hit.object, 'openingId');
        if (opId) {
          return {
            furnitureId: null,
            stairId: null,
            openingId: opId,
            levelId: findUserDataString(hit.object, 'levelId'),
          };
        }
      }
      return { furnitureId: null, stairId: null, openingId: null, levelId: null };
    };

    const onPointerDown = (e: PointerEvent) => {
      const state = usePlinthStore.getState();
      if (state.camera3d.mode !== 'orbit' || e.button !== 0) return;

      const hit = raycastScene(e.clientX, e.clientY);
      const isSelectedFurn =
        hit.furnitureId !== null &&
        state.selection?.kind === 'furniture' &&
        state.selection.id === hit.furnitureId;

      if (isSelectedFurn && hit.furnitureId) {
        const levels = getPlanLevels(state.plan);
        const ownerLevel = levels.find((l) =>
          l.furniture.some((f) => f.id === hit.furnitureId),
        );
        const item = ownerLevel?.furniture.find((f) => f.id === hit.furnitureId);

        if (item && ownerLevel) {
          const localFfl =
            ownerLevel.elevationM + getLevelFflAtPoint(ownerLevel, item.x, item.y);
          const padElev = state.plan.site?.placement.padElevationM ?? 0;
          const worldPlaneY = localFfl + padElev;
          const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -worldPlaneY);

          toNdc(e.clientX, e.clientY);
          raycaster.setFromCamera(pointerNdc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, hitVec)) {
            buildingGroup.updateMatrixWorld(true);
            const localHit = buildingGroup.worldToLocal(hitVec.clone());
            controls.setOrbitEnabled(false);
            state.snapshotHistory();
            dragState = {
              furnitureId: item.id,
              plane: dragPlane,
              offsetX: item.x - localHit.x,
              offsetZ: item.y - localHit.z,
              moved: false,
            };
            updateCursor('grabbing');
            canvas.setPointerCapture?.(e.pointerId);
            return;
          }
        }
      }

      downCandidate = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        hitFurnitureId: hit.furnitureId,
        hitStairId: hit.stairId,
        hitOpeningId: hit.openingId,
        hitLevelId: hit.levelId,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      const state = usePlinthStore.getState();
      if (state.camera3d.mode !== 'orbit') {
        updateCursor('grab');
        return;
      }

      if (dragState) {
        toNdc(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(dragState.plane, hitVec)) {
          buildingGroup.updateMatrixWorld(true);
          const localHit = buildingGroup.worldToLocal(hitVec.clone());
          const nx = Number((localHit.x + dragState.offsetX).toFixed(3));
          const nz = Number((localHit.z + dragState.offsetZ).toFixed(3));
          dragState.moved = true;
          state.updateFurniture(dragState.furnitureId, { x: nx, y: nz }, false);
        }
        return;
      }

      if (e.buttons === 0) {
        const hit = raycastScene(e.clientX, e.clientY);
        if (
          hit.furnitureId &&
          state.selection?.kind === 'furniture' &&
          state.selection.id === hit.furnitureId
        ) {
          updateCursor('grab');
        } else if (hit.furnitureId || hit.stairId || hit.openingId) {
          updateCursor('pointer');
        } else {
          updateCursor('default');
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragState) {
        const finished = dragState;
        dragState = null;
        controls.setOrbitEnabled(true);
        updateCursor('grab');
        try {
          canvas.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore if not captured
        }
        if (finished.moved) {
          const latest = usePlinthStore.getState();
          latest.commitPlan(latest.plan, { pushHistory: false });
        }
        return;
      }

      if (downCandidate && downCandidate.pointerId === e.pointerId) {
        const dist = Math.hypot(e.clientX - downCandidate.x, e.clientY - downCandidate.y);
        const { hitFurnitureId, hitStairId, hitOpeningId, hitLevelId } = downCandidate;
        downCandidate = null;

        if (dist < 5) {
          const state = usePlinthStore.getState();
          if (hitFurnitureId) {
            if (hitLevelId && hitLevelId !== state.activeLevelId) {
              state.setActiveLevel(hitLevelId);
            }
            usePlinthStore.getState().setSelection({ kind: 'furniture', id: hitFurnitureId });
          } else if (hitStairId) {
            if (hitLevelId && hitLevelId !== state.activeLevelId) {
              state.setActiveLevel(hitLevelId);
            }
            usePlinthStore.getState().setSelection({ kind: 'stair', id: hitStairId });
          } else if (hitOpeningId) {
            state.toggleOpeningOpen(hitOpeningId);
          } else if (
            state.selection?.kind === 'furniture' ||
            state.selection?.kind === 'stair'
          ) {
            state.setSelection(null);
          }
        }
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for smooth Split & Full 3D transitions
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    // Main render loop
    let rafId = 0;
    let prevTime = performance.now();
    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = (now - prevTime) / 1000;
      prevTime = now;

      const arch = engineRef.current?.architecture;
      if (arch) {
        const lerpAlpha = Math.min(1, dt * 10);
        for (const handle of arch.openingHandles.values()) {
          const diff = handle.targetRatio - handle.currentRatio;
          if (Math.abs(diff) > 0.001) {
            handle.currentRatio += diff * lerpAlpha;
            handle.applyRatio(handle.currentRatio);
          } else if (handle.currentRatio !== handle.targetRatio) {
            handle.currentRatio = handle.targetRatio;
            handle.applyRatio(handle.currentRatio);
          }
        }
      }

      controls.update(dt);
      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('webglcontextlost', handleContextLost);

      controls.dispose();
      furnitureManager.dispose();
      while (interiorLightsGroup.children.length > 0) {
        const child = interiorLightsGroup.children[0]!;
        interiorLightsGroup.remove(child);
        if (child instanceof THREE.Light) child.dispose();
      }
      sunLight.dispose();
      fillLight.dispose();
      hemiLight.dispose();

      if (engineRef.current?.architecture) {
        buildingGroup.remove(engineRef.current.architecture.group);
        disposeObject3D(engineRef.current.architecture.group);
      }
      if (engineRef.current?.terrainGroup) {
        scene.remove(engineRef.current.terrainGroup);
        disposeObject3D(engineRef.current.terrainGroup);
      }
      if (engineRef.current?.skirtGroup) {
        scene.remove(engineRef.current.skirtGroup);
        disposeObject3D(engineRef.current.skirtGroup);
      }

      disposeTextures();
      pmremEnv.dispose();
      roomEnv.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
      engineRef.current = null;
    };
  }, []);

  // Sync building placement, architecture, terrain, foundation skirt, furniture, lighting & camera
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    // 1. Update building pad transform directly with zero mesh rebuilds
    applyBuildingPlacement(engine.buildingGroup, plan.site?.placement);

    // 2. Architecture rebuild if structure / wallMode / activeLevel / levelSlice / selection changed
    const nextArchSig = computeArchitectureSignature(
      plan,
      camera3d.wallMode,
      selection,
      activeLevelId,
      camera3d.levelSlice,
    );
    if (nextArchSig !== engine.archSig) {
      if (engine.architecture) {
        engine.buildingGroup.remove(engine.architecture.group);
        disposeObject3D(engine.architecture.group);
      }
      const nextArch = buildArchitecture(
        plan,
        camera3d.wallMode,
        selection,
        undefined,
        activeLevelId,
        camera3d.levelSlice,
      );
      engine.buildingGroup.add(nextArch.group);
      engine.architecture = nextArch;
      engine.archSig = nextArchSig;
    } else if (engine.architecture) {
      const visible = getVisibleLevels(plan, activeLevelId, camera3d.levelSlice);
      for (const lvl of visible) {
        for (const op of lvl.openings) {
          const handle = engine.architecture.openingHandles.get(op.id);
          if (handle) {
            handle.targetRatio = op.openRatio;
          }
        }
      }
    }

    // 3. Terrain mesh & contours (signature excludes site.placement!)
    const isDusk = camera3d.timeOfDay >= 18.5 || camera3d.timeOfDay <= 6.5;
    const terrainVisible = Boolean(plan.site && camera3d.showTerrain);

    if (engine.architecture) {
      engine.architecture.siteMesh.visible = !terrainVisible;
      engine.architecture.plinthMesh.visible = !terrainVisible;
    }

    const nextTerrainSig = computeTerrainSignature(
      plan,
      plan.site,
      isDusk,
      camera3d.showTerrain,
    );
    if (nextTerrainSig !== engine.terrainSig) {
      if (engine.terrainGroup) {
        engine.scene.remove(engine.terrainGroup);
        disposeObject3D(engine.terrainGroup);
        engine.terrainGroup = null;
      }
      if (plan.site && camera3d.showTerrain) {
        const nextTerrain = buildTerrain3D(plan, plan.site, isDusk);
        engine.scene.add(nextTerrain);
        engine.terrainGroup = nextTerrain;
      }
      engine.terrainSig = nextTerrainSig;
    }

    // 4. Foundation stem-wall skirt beneath hillside buildings
    const nextSkirtSig = computeSkirtSignature(plan, camera3d.showTerrain);
    if (nextSkirtSig !== engine.skirtSig) {
      if (engine.skirtGroup) {
        engine.scene.remove(engine.skirtGroup);
        disposeObject3D(engine.skirtGroup);
        engine.skirtGroup = null;
      }
      if (plan.site && camera3d.showTerrain) {
        const nextSkirt = buildFoundationSkirt(plan, plan.site);
        engine.scene.add(nextSkirt);
        engine.skirtGroup = nextSkirt;
      }
      engine.skirtSig = nextSkirtSig;
    }

    // 5. Controls, furniture diffing, lighting & camera presets
    if (engine.architecture) {
      engine.controls.updatePlanData(
        plan,
        engine.architecture.bounds,
        activeLevelId,
        camera3d.levelSlice,
      );
    }

    engine.furnitureManager.sync(
      plan,
      selection,
      showFurniture,
      activeLevelId,
      camera3d.levelSlice,
    );
    engine.syncLighting(
      camera3d.timeOfDay,
      camera3d.nightLights,
      plan,
      activeLevelId,
      camera3d.levelSlice,
      camera3d.showTerrain,
    );

    if (plan.meta.id !== engine.lastPlanId) {
      engine.lastPlanId = plan.meta.id;
      engine.controls.jumpToPreset('iso');
    }

    engine.controls.setMode(camera3d.mode);

    if (camera3d.presetNonce !== engine.lastPresetNonce) {
      engine.lastPresetNonce = camera3d.presetNonce;
      if (camera3d.focusRoomId) {
        engine.controls.flyToRoom(camera3d.focusRoomId, activeLevelId);
      } else if (camera3d.presetView) {
        engine.controls.animatePreset(camera3d.presetView);
      }
    }
  }, [plan, activeLevelId, selection, showFurniture, camera3d]);

  // Screenshot capture on nonce increment
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (screenshotNonce === engine.lastScreenshotNonce) return;
    engine.lastScreenshotNonce = screenshotNonce;

    engine.renderer.render(engine.scene, engine.camera);
    const dataUrl = engine.renderer.domElement.toDataURL('image/png');
    const slug = (plan.meta.name || 'plinth-plan')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `plinth-3d-${slug || 'view'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, [screenshotNonce, plan.meta.name]);

  if (webglError) {
    return (
      <div
        role="alert"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          padding: '24px',
          background: 'var(--canvas-bg)',
          color: 'var(--ink-primary)',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-strong)',
            background: 'var(--panel-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--state-warn)',
          }}
        >
          <Box size={22} />
        </div>
        <div style={{ fontSize: 'var(--text-md)', fontWeight: 600 }}>
          3D Viewport Unavailable
        </div>
        <div
          style={{
            maxWidth: 360,
            fontSize: 'var(--text-sm)',
            color: 'var(--ink-secondary)',
          }}
        >
          {webglError}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: 'var(--canvas-bg)',
      }}
    >
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '100%',
          cursor: cursorStyle,
          touchAction: 'none',
        }}
        aria-label="3D Architectural Walkthrough Viewport"
      />

      {camera3d.mode === 'walk' && (
        <div
          className="mono"
          style={{
            position: 'absolute',
            left: 14,
            bottom: 14,
            padding: '6px 12px',
            borderRadius: 'var(--radius-pill)',
            background: 'rgba(26, 36, 51, 0.88)',
            border: '1px solid var(--shell-border)',
            color: 'var(--shell-text)',
            fontSize: 'var(--text-xs)',
            letterSpacing: '0.02em',
            pointerEvents: 'none',
            userSelect: 'none',
          }}
        >
          WASD move · Drag look · E door · Esc orbit
        </div>
      )}
    </div>
  );
};

export default Scene3D;

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Dimension, LabelSettings, LivePlayer, StructureMarker, TextureStyle, Waypoint } from '../../../shared/types';
import { STRUCTURES } from '../../../shared/structures';
import { api } from '../../platform';
import { useApp } from '../../state/store';
import { provider } from '../../world/provider';
import type { ChunkTerrain } from '../../engine/client';
import { liveChunkToTerrain } from '../../world/liveChunks';
import { ViewerControls, type CameraMode } from './controls';
import {
  createPlayerMarkers,
  createStructureMarkers,
  createWaypointMarkers,
  disposeMarkers,
  setMarkerLabels,
  updateLabelScales,
  type MarkerHandle,
} from './markers';
import { buildChunkGeometry, type NeighborChunks } from './terrain';
import { buildLodGeometry, resampleHeights } from './lod';
import { isCompleteLiveChunk } from '../../world/liveChunks';
import { structureDepth } from './features';
import { loadViewerAtlas, type ViewerAtlas } from './textures';

export interface ViewerStats {
  chunks: number;
  triangles: number;
  fps: number;
  pending: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  mode: CameraMode;
  /** Verified chunks from the running game that are currently loaded. */
  verifiedChunks: number;
  /** Distant LOD tiles and their triangle count. */
  lodTiles: number;
  lodTriangles: number;
}

export interface ViewerHoverBlock {
  x: number;
  y: number;
  z: number;
  verified: boolean;
}

export interface TextureInfo {
  label: string;
  source: string | null;
}

interface ViewerProps {
  worldKey: string;
  dimension: Dimension;
  initialFocus: { x: number; y: number; z: number } | null;
  initialCenter: { x: number; z: number };
  caves: boolean;
  trees: boolean;
  labels: LabelSettings;
  structureVisibility: Record<string, boolean>;
  players: LivePlayer[];
  mode: CameraMode;
  rebuildNonce: number;
  teleport: { x: number; y: number; z: number; nonce: number; near?: boolean } | null;
  onCreateWaypoint: (point: { x: number; y: number; z: number }) => void;
  onSelectStructure: (structure: StructureMarker | null) => void;
  onStats: (stats: ViewerStats) => void;
  onModeChange: (mode: CameraMode) => void;
  onTextureInfo?: (info: TextureInfo | null) => void;
  onHoverBlock?: (block: ViewerHoverBlock | null) => void;
}

interface ViewerApi {
  setWaypoints: (waypoints: Waypoint[]) => void;
  setPlayers: (players: LivePlayer[]) => void;
  setLabels: (labels: LabelSettings) => void;
  setStructureVisibility: (visibility: Record<string, boolean>) => void;
  setCaves: (enabled: boolean) => void;
  setTrees: (enabled: boolean) => void;
  teleport: (x: number, y: number, z: number) => void;
  flyTo: (x: number, y: number, z: number) => void;
  setMode: (mode: CameraMode) => void;
  setTextureStyle: (style: TextureStyle) => void;
  reset: () => void;
  rebuild: () => void;
  lock: () => void;
}

interface ChunkObject {
  solid?: THREE.Mesh;
  water?: THREE.Mesh;
  triangles: number;
}

const SKY: Record<Dimension, number> = {
  overworld: 0x8fb4d6,
  nether: 0x3a1717,
  end: 0x241c33,
};

const HORIZON: Record<Dimension, number> = {
  overworld: 0xcfe3f3,
  nether: 0x5f231a,
  end: 0x3a2f52,
};

const SKY_GRADIENT: Record<Dimension, [string, string]> = {
  overworld: ['#5f92c7', '#d6e7f5'],
  nether: ['#1c0909', '#6b2a1c'],
  end: ['#0d0a16', '#40345c'],
};

function createSkyTexture(dimension: Dimension): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const [top, bottom] = SKY_GRADIENT[dimension];
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, top);
    gradient.addColorStop(0.62, bottom);
    gradient.addColorStop(1, top);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function ViewerCanvas({
  worldKey,
  dimension,
  initialFocus,
  initialCenter,
  caves,
  trees,
  labels,
  structureVisibility,
  players,
  mode,
  rebuildNonce,
  teleport,
  onCreateWaypoint,
  onSelectStructure,
  onStats,
  onModeChange,
  onTextureInfo,
  onHoverBlock,
}: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ViewerApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [locked, setLocked] = useState(false);
  const propsRef = useRef({
    onCreateWaypoint,
    onSelectStructure,
    onStats,
    onModeChange,
    onTextureInfo,
    onHoverBlock,
    teleport,
  });
  propsRef.current = { onCreateWaypoint, onSelectStructure, onStats, onModeChange, onTextureInfo, onHoverBlock, teleport };
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const settings = useApp((state) => state.settings);
  const textureStyle = useApp((state) => state.settings.textureStyle);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const waypoints = useApp((state) => state.waypoints);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setError(null);
    setContextLost(false);
    setLocked(false);

    const probeCanvas = document.createElement('canvas');
    const probe = probeCanvas.getContext('webgl2');
    if (!probe) {
      setError('WorldLens needs WebGL 2 for the 3D view. Enable hardware acceleration in your browser or graphics driver and reopen this page.');
      return;
    }
    probe.getExtension('WEBGL_lose_context')?.loseContext();

    const canvas = document.createElement('canvas');
    canvas.className = 'viewer-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Interactive 3D view of the Minecraft world');
    container.appendChild(canvas);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start WebGL.');
      return;
    }

    let alive = true;
    let raf = 0;
    const world = provider();
    const biomeNames = world.biomeNames;
    const seed = world.seed;
    const isSeedWorld = world.kind === 'seed';

    const performanceSettings = () => settingsRef.current.performance;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, performanceSettings().maxPixelRatio));
    renderer.setSize(container.clientWidth || 1, container.clientHeight || 1, false);
    renderer.setClearColor(SKY[dimension], 1);
    renderer.shadowMap.enabled = performanceSettings().shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const skyTexture = createSkyTexture(dimension);
    scene.background = skyTexture;

    const camera = new THREE.PerspectiveCamera(70, (container.clientWidth || 1) / (container.clientHeight || 1), 0.1, 4000);

    const hemisphere = new THREE.HemisphereLight(0xcfe2ff, 0x3d3526, 1.05);
    scene.add(hemisphere);
    const sun = new THREE.DirectionalLight(0xfff3dd, 1.5);
    sun.position.set(120, 220, 80);
    sun.castShadow = performanceSettings().shadows;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 600;
    const shadowSpan = 90;
    sun.shadow.camera.left = -shadowSpan;
    sun.shadow.camera.right = shadowSpan;
    sun.shadow.camera.top = shadowSpan;
    sun.shadow.camera.bottom = -shadowSpan;
    sun.shadow.bias = -0.0008;
    sun.shadow.camera.updateProjectionMatrix();
    scene.add(sun);
    scene.add(sun.target);
    const ambient = new THREE.AmbientLight(0xffffff, 0.22);
    scene.add(ambient);

    const grid = new THREE.GridHelper(512, 64, 0x5c7185, 0x435261);
    const gridMaterial = grid.material as THREE.Material;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.18;
    grid.position.y = 0;
    scene.add(grid);

    const solidMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
    });
    // Vanilla water textures are almost greyscale and get their colour from
    // the biome water tint. White water over a sandy bed reads as yellow, so
    // the real-texture case is tinted with the ocean water colour.
    const WATER_TINT = 0x3f76e4;
    const waterMaterial = new THREE.MeshLambertMaterial({
      color: WATER_TINT,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    let atlas: ViewerAtlas | null = null;
    let atlasStyle: TextureStyle | null = null;
    let atlasToken = 0;
    let treesEnabled = trees;
    let geodes: StructureMarker[] = [];
    let mineshafts: StructureMarker[] = [];

    const chunkData = new Map<string, ChunkTerrain>();
    const chunkObjects = new Map<string, ChunkObject>();
    const inFlight = new Set<string>();
    const missing = new Set<string>();
    const queue: { cx: number; cz: number; distance: number }[] = [];
    const solidMeshes: THREE.Mesh[] = [];
    let structureMarkers: MarkerHandle | null = null;
    let waypointMarkers: MarkerHandle | null = null;
    let playerMarkers: MarkerHandle | null = null;
    let structureSprites: THREE.Object3D[] = [];
    let currentStructures: StructureMarker[] = [];
    const verifiedKeys = new Set<string>();
    const liveRequested = new Map<string, number>();
    let liveTimer = 0;
    let needsInitialFocus = true;
    let lastStructureFetch = { x: Number.NaN, z: Number.NaN, at: 0 };
    let lastFeatureKey = '';
    let structureToken = 0;
    let cavesEnabled = caves;
    let totalTriangles = 0;
    let planClock = 0;

    const key = (cx: number, cz: number) => `${cx},${cz}`;

    const hoverBox = new THREE.Box3Helper(
      new THREE.Box3(new THREE.Vector3(), new THREE.Vector3()),
      0x6fe3b4,
    );
    hoverBox.visible = false;
    scene.add(hoverBox);

    const controls = new ViewerControls(camera, canvas, {
      onModeChange: (mode) => propsRef.current.onModeChange(mode),
      onLockChange: (value) => {
        if (alive) setLocked(value);
      },
      onPick: (event) => {
        const structureHit = raycast(event.clientX, event.clientY, structureSprites)[0];
        if (structureHit) {
          const structure = structureHit.object.userData.structure as StructureMarker | undefined;
          if (structure) {
            propsRef.current.onSelectStructure(structure);
            return;
          }
        }
        const waypointHit = raycast(event.clientX, event.clientY, waypointMarkers?.pickables ?? [])[0];
        if (waypointHit) {
          const waypoint = waypointHit.object.userData.waypoint as Waypoint | undefined;
          if (waypoint) {
            controls.setPosition(waypoint.x, waypoint.y + 8, waypoint.z);
            return;
          }
        }
        const block = pickBlock(event.clientX, event.clientY);
        if (block) propsRef.current.onCreateWaypoint(block);
      },
      onFocus: (event) => {
        const hit = raycast(event.clientX, event.clientY, solidMeshes)[0];
        if (!hit) return;
        if (controls.mode === 'fly') controls.setMode('orbit');
        controls.setTarget(hit.point.clone());
      },
    });
    controls.invertY = settingsRef.current.invertY;
    controls.speed = 26 * settingsRef.current.cameraSpeed;
    if (modeRef.current !== 'fly') controls.setMode(modeRef.current);

    const spawn = world.spawn ?? { x: 0, z: 0 };
    const center = initialCenter ?? spawn;
    if (initialFocus) {
      // Start beside the feature the user came here for. The depth stakes are
      // visible through terrain, so an underground feature stays findable.
      controls.setNear(initialFocus.x, initialFocus.y, initialFocus.z, 14);
      needsInitialFocus = false;
    } else {
      controls.setPosition(center.x, 72, center.z);
      // The camera is already at the map centre. Do not let the first chunk
      // move it again; that jumps the view away from the hand-off point.
      needsInitialFocus = false;
    }

    const raycaster = new THREE.Raycaster();
    function raycast(clientX: number, clientY: number, objects: THREE.Object3D[]) {
      if (!objects.length) return [] as THREE.Intersection[];
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      raycaster.far = 900;
      return raycaster.intersectObjects(objects, false);
    }

    function pickBlock(clientX: number, clientY: number) {
      const hit = raycast(clientX, clientY, solidMeshes)[0];
      if (!hit || !hit.face) return null;
      const point = hit.point.clone().addScaledVector(hit.face.normal, -0.01);
      return { x: Math.floor(point.x), y: Math.floor(point.y), z: Math.floor(point.z) };
    }

    function disposeChunkObject(object: ChunkObject | undefined) {
      if (!object) return;
      if (object.solid) {
        object.solid.geometry.dispose();
        object.solid.removeFromParent();
        const index = solidMeshes.indexOf(object.solid);
        if (index >= 0) solidMeshes.splice(index, 1);
      }
      if (object.water) {
        object.water.geometry.dispose();
        object.water.removeFromParent();
      }
      totalTriangles -= object.triangles;
    }

    function buildChunk(cx: number, cz: number) {
      const chunkKey = key(cx, cz);
      const data = chunkData.get(chunkKey);
      if (!data) return;
      const neighbors: NeighborChunks = {
        negX: chunkData.get(key(cx - 1, cz)),
        posX: chunkData.get(key(cx + 1, cz)),
        negZ: chunkData.get(key(cx, cz - 1)),
        posZ: chunkData.get(key(cx, cz + 1)),
      };
      const geometry = buildChunkGeometry(data, neighbors, biomeNames, dimension, {
        caves: cavesEnabled,
        seed,
        atlas,
        trees: treesEnabled,
        geodes,
        mineshafts,
        structures: currentStructures,
      });

      disposeChunkObject(chunkObjects.get(chunkKey));
      const object: ChunkObject = { triangles: geometry.triangles };

      if (geometry.solid) {
        const buffer = new THREE.BufferGeometry();
        buffer.setAttribute('position', new THREE.BufferAttribute(geometry.solid.positions, 3));
        buffer.setAttribute('normal', new THREE.BufferAttribute(geometry.solid.normals, 3));
        buffer.setAttribute('color', new THREE.BufferAttribute(geometry.solid.colors, 3));
        if (geometry.solid.uvs.length) buffer.setAttribute('uv', new THREE.BufferAttribute(geometry.solid.uvs, 2));
        buffer.computeBoundingSphere();
        const mesh = new THREE.Mesh(buffer, solidMaterial);
        mesh.position.set(cx * 16, 0, cz * 16);
        mesh.userData.chunk = chunkKey;
        mesh.castShadow = performanceSettings().shadows;
        mesh.receiveShadow = performanceSettings().shadows;
        scene.add(mesh);
        solidMeshes.push(mesh);
        object.solid = mesh;
      }

      if (geometry.water) {
        const buffer = new THREE.BufferGeometry();
        buffer.setAttribute('position', new THREE.BufferAttribute(geometry.water.positions, 3));
        buffer.setAttribute('normal', new THREE.BufferAttribute(geometry.water.normals, 3));
        buffer.setAttribute('color', new THREE.BufferAttribute(geometry.water.colors, 3));
        if (geometry.water.uvs.length) buffer.setAttribute('uv', new THREE.BufferAttribute(geometry.water.uvs, 2));
        buffer.computeBoundingSphere();
        const mesh = new THREE.Mesh(buffer, waterMaterial);
        mesh.position.set(cx * 16, 0, cz * 16);
        mesh.renderOrder = 2;
        scene.add(mesh);
        object.water = mesh;
      }

      chunkObjects.set(chunkKey, object);
      totalTriangles += geometry.triangles;

      if (needsInitialFocus) {
        controls.setPosition(cx * 16 + 8, geometry.surfaceAverage + 14, cz * 16 + 8);
        needsInitialFocus = false;
      }
    }

    const dirty = new Set<string>();
    function markDirty(cx: number, cz: number) {
      const chunkKey = key(cx, cz);
      if (chunkData.has(chunkKey)) dirty.add(chunkKey);
    }
    function rebuildAround(cx: number, cz: number) {
      markDirty(cx, cz);
      markDirty(cx - 1, cz);
      markDirty(cx + 1, cz);
      markDirty(cx, cz - 1);
      markDirty(cx, cz + 1);
    }
    function processDirty() {
      const budget = Math.max(1, Math.min(4, performanceSettings().chunkBudgetPerFrame));
      for (let i = 0; i < budget && dirty.size > 0; i++) {
        const next = dirty.values().next().value as string | undefined;
        if (!next) break;
        dirty.delete(next);
        const [cx, cz] = next.split(',').map(Number);
        buildChunk(cx, cz);
      }
    }

    function requestChunk(cx: number, cz: number) {
      const chunkKey = key(cx, cz);
      if (chunkData.has(chunkKey) || inFlight.has(chunkKey) || missing.has(chunkKey)) return;
      const bounds = world.bounds?.();
      if (bounds && (cx < bounds.minChunkX || cx > bounds.maxChunkX || cz < bounds.minChunkZ || cz > bounds.maxChunkZ)) {
        missing.add(chunkKey);
        return;
      }
      inFlight.add(chunkKey);
      void world
        .terrain(dimension, [{ cx, cz }])
        .then((chunks) => {
          if (!alive) return;
          inFlight.delete(chunkKey);
          const chunk = chunks[0];
          if (!chunk) {
            missing.add(chunkKey);
            window.setTimeout(() => missing.delete(chunkKey), 20000);
            return;
          }
          // A generated answer that arrives after verified data must not
          // replace it. Verified blocks win for the life of the view.
          if (verifiedKeys.has(chunkKey) || chunkData.get(chunkKey)?.verified) return;
          chunkData.set(chunkKey, chunk);
          setError(null);
          rebuildAround(cx, cz);
        })
        .catch((caught: unknown) => {
          if (!alive) return;
          inFlight.delete(chunkKey);
          missing.add(chunkKey);
          window.setTimeout(() => missing.delete(chunkKey), 15000);
          if (chunkObjects.size === 0) {
            setError(caught instanceof Error ? caught.message : 'Terrain generation failed.');
          }
        });
    }

    function planChunks() {
      const centerX = camera.position.x;
      const centerZ = camera.position.z;
      const radius = Math.max(2, Math.min(14, performanceSettings().renderDistance));
      const centerCx = Math.floor(centerX / 16);
      const centerCz = Math.floor(centerZ / 16);

      for (const [chunkKey, object] of chunkObjects) {
        const [cx, cz] = chunkKey.split(',').map(Number);
        if (Math.hypot(cx - centerCx, cz - centerCz) > radius + 1.5) {
          disposeChunkObject(object);
          chunkObjects.delete(chunkKey);
          chunkData.delete(chunkKey);
          // Forget the marker as well, so a verified chunk is fetched again
          // from the cached live payload when the camera returns. The chunk
          // itself is never downgraded to generated terrain.
          verifiedKeys.delete(chunkKey);
          liveRequested.delete(chunkKey);
        }
      }

      queue.length = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const cx = centerCx + dx;
          const cz = centerCz + dz;
          if (Math.hypot(dx, dz) > radius) continue;
          const chunkKey = key(cx, cz);
          if (chunkData.has(chunkKey) || inFlight.has(chunkKey) || missing.has(chunkKey)) continue;
          queue.push({ cx, cz, distance: Math.hypot(dx, dz) });
        }
      }
      queue.sort((a, b) => a.distance - b.distance);
    }

    function processQueue() {
      const budget = Math.max(1, Math.min(8, performanceSettings().chunkBudgetPerFrame));
      for (let i = 0; i < budget && queue.length; i++) {
        const next = queue.shift();
        if (next) requestChunk(next.cx, next.cz);
      }
    }

    function depthAdjusted(structure: StructureMarker): StructureMarker {
      if (!isSeedWorld) return structure;
      const depth = structureDepth(structure.key, structure.x, structure.z, seed);
      return depth == null ? structure : { ...structure, y: depth };
    }

    function makeStructureMarkers(list: StructureMarker[]) {
      disposeMarkers(structureMarkers);
      const settings = settingsRef.current;
      structureMarkers = createStructureMarkers(list, {
        labels: settings.labels.structures,
        terrain: settings.labels.terrain,
        visibility: settings.structureVisibility.viewer,
      });
      structureSprites = structureMarkers.pickables;
      scene.add(structureMarkers.group);
    }

    function makeWaypointMarkers(list: Waypoint[]) {
      disposeMarkers(waypointMarkers);
      waypointMarkers = createWaypointMarkers(
        list.filter((waypoint) => waypoint.dimension === dimension),
        settingsRef.current.labels.waypoints,
      );
      scene.add(waypointMarkers.group);
    }

    function makePlayerMarkers(list: LivePlayer[]) {
      disposeMarkers(playerMarkers);
      playerMarkers = createPlayerMarkers(
        list.filter((player) => player.dimension === dimension),
        settingsRef.current.labels.players,
      );
      scene.add(playerMarkers.group);
    }

    function refreshStructures(force = false) {
      const now = performance.now();
      const moved = Math.hypot(camera.position.x - lastStructureFetch.x, camera.position.z - lastStructureFetch.z);
      if (!force && now - lastStructureFetch.at < 1500) return;
      if (!force && moved < 128) return;
      lastStructureFetch = { x: camera.position.x, z: camera.position.z, at: now };
      const types = STRUCTURES.filter((structure) => structure.dimension === dimension).map((structure) => structure.type);
      const radius = Math.max(192, performanceSettings().renderDistance * 16 * 1.4);
      const token = ++structureToken;
      void Promise.all([
        world.structures({
          dimension,
          types,
          centerX: camera.position.x,
          centerZ: camera.position.z,
          radiusBlocks: radius,
          limit: 120,
        }),
        world.structures({
          dimension,
          types: [17],
          centerX: camera.position.x,
          centerZ: camera.position.z,
          radiusBlocks: radius * 1.25,
          limit: 80,
        }),
        world.structures({
          dimension,
          types: [15],
          centerX: camera.position.x,
          centerZ: camera.position.z,
          radiusBlocks: radius * 1.25,
          limit: 40,
        }),
      ])
        .then(([markers, geodeList, shaftList]) => {
          if (!alive || token !== structureToken) return;
          const merged = new Map<string, StructureMarker>();
          for (const structure of [...markers, ...geodeList, ...shaftList]) merged.set(structure.id, depthAdjusted(structure));
          const list = Array.from(merged.values());
          const nextGeodes = list.filter((structure) => structure.key === 'geode');
          const nextShafts = list.filter((structure) => structure.key === 'mineshaft');
          const featureKey = list
            .map((structure) => `${structure.id}:${structure.y ?? 0}`)
            .sort()
            .join('|');
          const changed = featureKey !== lastFeatureKey;
          lastFeatureKey = featureKey;
          geodes = nextGeodes;
          mineshafts = nextShafts;
          currentStructures = list;

          makeStructureMarkers(list);
          if (changed) rebuildAll();
        })
        .catch(() => undefined);
    }

    function rebuildAll() {
      for (const chunkKey of chunkObjects.keys()) dirty.add(chunkKey);
    }

    apiRef.current = {
      setWaypoints: (list) => {
        makeWaypointMarkers(list);
      },
      setPlayers: (list) => {
        makePlayerMarkers(list);
      },
      setLabels: (next) => {
        // Category switches only touch their own name plates. Markers, depth
        // stakes and terrain stay exactly as they are.
        for (const sprite of structureMarkers?.labels ?? []) sprite.userData.categoryOff = !next.structures;
        for (const sprite of waypointMarkers?.labels ?? []) sprite.userData.categoryOff = !next.waypoints;
        for (const sprite of playerMarkers?.labels ?? []) sprite.userData.categoryOff = !next.players;
        setMarkerLabels(structureMarkers, next.structures);
        setMarkerLabels(waypointMarkers, next.waypoints);
        setMarkerLabels(playerMarkers, next.players);
        // Depth stakes are terrain labels: rebuilding the marker group is the
        // cheapest way to add or remove only those lines.
        if (next.terrain !== labelsRef.current.terrain) makeStructureMarkers(currentStructures);
        hoverBox.visible = false;
      },
      setStructureVisibility: () => {
        // Filter the existing marker list; never ask the generator again.
        makeStructureMarkers(currentStructures);
      },
      setCaves: (enabled) => {
        if (cavesEnabled === enabled) return;
        cavesEnabled = enabled;
        rebuildAll();
      },
      setTrees: (enabled) => {
        if (treesEnabled === enabled) return;
        treesEnabled = enabled;
        rebuildAll();
      },
      teleport: (x, y, z) => controls.setPosition(x, y, z),
      flyTo: (x, y, z) => controls.setNear(x, y, z),
      setMode: (nextMode) => controls.setMode(nextMode),
      setTextureStyle: (style) => loadAtlas(style),
      reset: () => {
        controls.resetRequested = true;
      },
      rebuild: () => rebuildAll(),
      lock: () => controls.requestLook(),
    };
    apiRef.current.setWaypoints(waypoints);
    apiRef.current.setPlayers(players);

    // ---- Distant terrain (LOD) -----------------------------------------
    // Full-detail chunks cover a circle of `renderDistance` chunks. Beyond
    // that, two coarser rings continue the same surface heights and biome
    // colours out to the configured far distance. Cells inside the full
    // detail circle are skipped so the two representations do not overlap.
    interface LodTile {
      mesh: THREE.Mesh;
      water?: THREE.Mesh;
      solidMaterial: THREE.MeshLambertMaterial;
      waterMaterial: THREE.MeshLambertMaterial;
      triangles: number;
      addedAt: number;
      camX: number;
      camZ: number;
      level: number;
      near: number;
    }
    const lodTiles = new Map<string, LodTile>();
    const lodInFlight = new Set<string>();
    let lodTriangles = 0;
    let lodDead = false;
    const LOD_TILE = 512;
    // Both bands use the same tile grid, so a tile belongs to exactly one
    // level and the two never draw the same ground. The 4-block cells of the
    // full-detail chunks meet the 8-block ring at the inner edge.
    const LOD_SPLIT = 1000;
    const LOD_BANDS = [
      { level: 1, cellBlocks: 8, tileBlocks: LOD_TILE, cells: 64, maxDistance: LOD_SPLIT },
      { level: 2, cellBlocks: 16, tileBlocks: LOD_TILE, cells: 32, maxDistance: Infinity },
    ];

    function lodKey(level: number, tx: number, tz: number) {
      return `${level}:${tx}:${tz}`;
    }

    function disposeLodTile(tile: LodTile) {
      tile.mesh.geometry.dispose();
      tile.solidMaterial.dispose();
      tile.mesh.removeFromParent();
      if (tile.water) {
        tile.water.geometry.dispose();
        tile.waterMaterial.dispose();
        tile.water.removeFromParent();
      }
      lodTriangles -= tile.triangles;
    }

    function requestLodTile(level: number, tx: number, tz: number, near: number) {
      const band = LOD_BANDS.find((entry) => entry.level === level);
      if (!band) return;
      const key = lodKey(level, tx, tz);
      if (lodTiles.has(key) || lodInFlight.has(key)) return;
      lodInFlight.add(key);
      const originX = tx * band.tileBlocks;
      const originZ = tz * band.tileBlocks;
      const samples = band.tileBlocks / 4;
      const camX = camera.position.x;
      const camZ = camera.position.z;
      void Promise.all([
        world.heights(Math.floor(originX / 4), Math.floor(originZ / 4), samples, samples),
        world.biomes(originX, originZ, samples, samples),
      ])
        .then(([heights, biomes]) => {
          lodInFlight.delete(key);
          if (!alive || lodDead || lodTiles.has(key)) return;
          const stride = band.cellBlocks / 4;
          const cellHeights = resampleHeights(heights, samples, band.cells, stride);
          const cellBiomes = new Int32Array(band.cells * band.cells);
          for (let z = 0; z < band.cells; z++) {
            for (let x = 0; x < band.cells; x++) {
              const sx = Math.min(samples - 1, x * stride);
              const sz = Math.min(samples - 1, z * stride);
              cellBiomes[z * band.cells + x] = biomes[sz * samples + sx] ?? -1;
            }
          }
          const geometry = buildLodGeometry({
            heights: cellHeights,
            biomes: cellBiomes,
            biomeColors: world.biomeColors,
            cells: band.cells,
            cellBlocks: band.cellBlocks,
            originX,
            originZ,
            seaLevel: 63,
            skirt: band.level === 1 ? 20 : 36,
            skipCell: (wx, wz) => Math.hypot(wx - camX, wz - camZ) < near - 8,
          });
          if (geometry.triangles === 0) return;
          const tile: LodTile = {
            mesh: new THREE.Mesh(),
            solidMaterial: new THREE.MeshLambertMaterial({
              vertexColors: true,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0,
            }),
            waterMaterial: new THREE.MeshLambertMaterial({
              vertexColors: true,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0,
              depthWrite: false,
            }),
            triangles: geometry.triangles,
            addedAt: performance.now(),
            camX,
            camZ,
            level,
            near,
          };
          if (geometry.solid) {
            const buffer = new THREE.BufferGeometry();
            buffer.setAttribute('position', new THREE.BufferAttribute(geometry.solid.positions, 3));
            buffer.setAttribute('normal', new THREE.BufferAttribute(geometry.solid.normals, 3));
            buffer.setAttribute('color', new THREE.BufferAttribute(geometry.solid.colors, 3));
            buffer.computeBoundingSphere();
            tile.mesh.geometry = buffer;
            tile.mesh.material = tile.solidMaterial;
            scene.add(tile.mesh);
          }
          if (geometry.water) {
            const buffer = new THREE.BufferGeometry();
            buffer.setAttribute('position', new THREE.BufferAttribute(geometry.water.positions, 3));
            buffer.setAttribute('normal', new THREE.BufferAttribute(geometry.water.normals, 3));
            buffer.setAttribute('color', new THREE.BufferAttribute(geometry.water.colors, 3));
            buffer.computeBoundingSphere();
            const mesh = new THREE.Mesh(buffer, tile.waterMaterial);
            mesh.renderOrder = 1;
            scene.add(mesh);
            tile.water = mesh;
          }
          if (!tile.mesh.geometry.attributes.position) {
            tile.solidMaterial.dispose();
            tile.waterMaterial.dispose();
            return;
          }
          lodTiles.set(key, tile);
          lodTriangles += geometry.triangles;
        })
        .catch(() => {
          lodInFlight.delete(key);
        });
    }

    function planLod() {
      const perf = settingsRef.current.performance;
      if (!perf.distantTerrain || world.kind !== 'seed' || dimension !== 'overworld') {
        for (const tile of lodTiles.values()) disposeLodTile(tile);
        lodTiles.clear();
        return;
      }
      const near = Math.max(32, Math.min(16, perf.renderDistance) * 16);
      const far = Math.max(512, Math.min(4096, perf.farDistance));
      const camX = camera.position.x;
      const camZ = camera.position.z;
      const desired = new Set<string>();
      for (const band of LOD_BANDS) {
        if (band.level === 2 && perf.lodLevels < 2) continue;
        const reach = Math.min(far, band.maxDistance);
        const minTile = Math.floor((Math.min(camX, camZ) - reach) / band.tileBlocks) - 1;
        const maxTile = Math.floor((Math.max(camX, camZ) + reach) / band.tileBlocks) + 1;
        for (let tx = minTile; tx <= maxTile; tx++) {
          for (let tz = minTile; tz <= maxTile; tz++) {
            const centreX = (tx + 0.5) * band.tileBlocks;
            const centreZ = (tz + 0.5) * band.tileBlocks;
            const distance = Math.hypot(centreX - camX, centreZ - camZ);
            if (distance > reach) continue;
            // The split is by tile centre, so each square has one LOD level.
            if (band.level === 1 && distance > LOD_SPLIT) continue;
            if (band.level === 2 && distance <= LOD_SPLIT) continue;
            const half = band.tileBlocks * 0.72;
            // A tile that sits entirely inside full detail would only fight
            // with the chunk meshes. Keep the ones that meet the ring.
            if (distance + half < near) continue;
            desired.add(lodKey(band.level, tx, tz));
          }
        }
      }
      for (const [key, tile] of lodTiles) {
        const moved = Math.hypot(camera.position.x - tile.camX, camera.position.z - tile.camZ);
        if (!desired.has(key) || moved > 160 || Math.abs(tile.near - near) > 32) {
          disposeLodTile(tile);
          lodTiles.delete(key);
        }
      }
      const pending = [...desired]
        .filter((key) => !lodTiles.has(key) && !lodInFlight.has(key))
        .map((key) => {
          const [level, tx, tz] = key.split(':').map(Number);
          const distance = Math.hypot((tx + 0.5) * LOD_TILE - camera.position.x, (tz + 0.5) * LOD_TILE - camera.position.z);
          return { level, tx, tz, distance };
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 24);
      for (let i = 0; i < Math.min(2, pending.length); i++) {
        requestLodTile(pending[i].level, pending[i].tx, pending[i].tz, near);
      }
    }

    // ---- Verified live chunks -------------------------------------------
    // The companion mod answers chunk requests with real block data. A
    // verified chunk replaces the generated one and is never overwritten by
    // prediction again, for as long as this view is open.
    async function syncLiveChunks() {
      if (!alive) return;
      let status;
      try {
        status = await api.getLiveStatus();
      } catch {
        return;
      }
      if (!status?.paired || !status.world) return;
      const liveDimension = status.world.dimension;
      if (liveDimension !== dimension) return;
      const liveSeed = status.world.seed;
      if (!liveSeed || String(liveSeed) !== String(seed)) return;
      const centreCx = Math.floor(camera.position.x / 16);
      const centreCz = Math.floor(camera.position.z / 16);
      const radius = 2;
      const candidates: { cx: number; cz: number }[] = [];
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const cx = centreCx + dx;
          const cz = centreCz + dz;
          const key = `${cx},${cz}`;
          if (verifiedKeys.has(key)) continue;
          const chunk = chunkData.get(key);
          if (chunk?.verified) {
            verifiedKeys.add(key);
            continue;
          }
          candidates.push({ cx, cz });
        }
      }
      if (!candidates.length) return;
      const now = Date.now();
      const fresh = candidates.filter((entry) => {
        const key = `${entry.cx},${entry.cz}`;
        const last = liveRequested.get(key) ?? 0;
        return now - last > 8000;
      });
      if (fresh.length) {
        for (const entry of fresh.slice(0, 16)) liveRequested.set(`${entry.cx},${entry.cz}`, now);
        void api.requestLiveChunks(dimension, fresh.slice(0, 16)).catch(() => {});
      }
      let merged = 0;
      for (const entry of candidates.slice(0, 6)) {
        let live;
        try {
          live = await api.liveChunk(entry.cx, entry.cz, dimension);
        } catch {
          live = null;
        }
        if (!live || !alive || !isCompleteLiveChunk(live)) continue;
        try {
          let biomeIndex = -1;
          try {
            const biome = await world.biomeAt(dimension, entry.cx * 16 + 8, 64, entry.cz * 16 + 8);
            biomeIndex = biome?.id ?? -1;
          } catch {
            biomeIndex = -1;
          }
          const chunk = liveChunkToTerrain(live, { biomeIndex });
          chunkData.set(`${entry.cx},${entry.cz}`, chunk);
          verifiedKeys.add(`${entry.cx},${entry.cz}`);
          rebuildAround(entry.cx, entry.cz);
          merged++;
          if (merged >= 2) break;
        } catch {
          /* an incomplete payload leaves the generated chunk in place */
        }
      }
    }

    liveTimer = window.setInterval(() => void syncLiveChunks(), 3500);
    void syncLiveChunks();

    let pointerTimer = 0;
    const onPointerMove = (event: PointerEvent) => {
      if (pointerTimer || document.pointerLockElement === canvas) return;
      pointerTimer = window.setTimeout(() => {
        pointerTimer = 0;
        if (document.pointerLockElement === canvas) return;
        const hit = raycast(event.clientX, event.clientY, solidMeshes)[0];
        if (!hit) {
          hoverBox.visible = false;
          propsRef.current.onHoverBlock?.(null);
          return;
        }
        const chunkX = Math.floor(hit.point.x / 16);
        const chunkZ = Math.floor(hit.point.z / 16);
        const data = chunkData.get(key(chunkX, chunkZ));
        if (!data) {
          hoverBox.visible = false;
          propsRef.current.onHoverBlock?.(null);
          return;
        }
        hoverBox.box.min.set(chunkX * 16, data.minY, chunkZ * 16);
        hoverBox.box.max.set(chunkX * 16 + 16, data.minY + data.height, chunkZ * 16 + 16);
        hoverBox.visible = labelsRef.current.terrain;
        if (labelsRef.current.blocks) {
          const normal = hit.face?.normal ?? new THREE.Vector3(0, 1, 0);
          const point = hit.point.clone().addScaledVector(normal, -0.01);
          propsRef.current.onHoverBlock?.({
            x: Math.floor(point.x),
            y: Math.floor(point.y),
            z: Math.floor(point.z),
            verified: Boolean(data.verified),
          });
        } else {
          propsRef.current.onHoverBlock?.(null);
        }
      }, 90);
    };
    canvas.addEventListener('pointermove', onPointerMove);

    const resize = () => {
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const onLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
      cancelAnimationFrame(raf);
    };
    const onRestored = () => {
      setContextLost(false);
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    refreshStructures(true);
    planChunks();

    /** Point both materials at a freshly built atlas and repaint every chunk. */
    function applyAtlas(loaded: ViewerAtlas) {
      solidMaterial.map = loaded.texture;
      solidMaterial.alphaTest = 0.35;
      solidMaterial.needsUpdate = true;
      waterMaterial.map = loaded.texture;
      // Generated water art already carries its blue; tinting it again would
      // make it nearly black.
      waterMaterial.color.setHex(loaded.exact ? WATER_TINT : 0xffffff);
      waterMaterial.needsUpdate = true;
    }

    /** Textures stream in after the first coloured frames, then every loaded
     * chunk is rebuilt with UVs and the atlas material. */
    function loadAtlas(style: TextureStyle, force = false) {
      if (!force && style === atlasStyle) return;
      atlasStyle = style;
      const token = ++atlasToken;
      void loadViewerAtlas(style, world.version)
        .then((loaded) => {
          if (!alive || token !== atlasToken) {
            loaded.dispose();
            return;
          }
          const previous = atlas;
          atlas = loaded;
          applyAtlas(loaded);
          previous?.dispose();
          rebuildAll();
          propsRef.current.onTextureInfo?.({ label: loaded.label, source: loaded.source });
        })
        .catch(() => {
          if (!alive || token !== atlasToken) return;
          atlasStyle = null;
          propsRef.current.onTextureInfo?.({ label: 'Built-in textures', source: null });
        });
    }

    loadAtlas(settingsRef.current.textureStyle, true);

    let last = performance.now();
    let frames = 0;
    let fpsWindow = 0;
    let fps = 0;
    let lastCameraSpeedSetting = settingsRef.current.cameraSpeed;

    const emitStats = () => {
      let verified = 0;
      for (const chunkKey of verifiedKeys) if (chunkObjects.has(chunkKey)) verified++;
      propsRef.current.onStats({
        chunks: chunkObjects.size,
        triangles: totalTriangles,
        fps,
        pending: queue.length + inFlight.size,
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        speed: controls.speed,
        mode: controls.mode,
        verifiedChunks: verified,
        lodTiles: lodTiles.size,
        lodTriangles,
      });
    };

    let lodClock = 0;

    const frame = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      controls.invertY = settingsRef.current.invertY;
      const cameraSpeedSetting = settingsRef.current.cameraSpeed;
      if (cameraSpeedSetting !== lastCameraSpeedSetting) {
        controls.speed = Math.max(2, Math.min(320, controls.speed * (cameraSpeedSetting / lastCameraSpeedSetting)));
        lastCameraSpeedSetting = cameraSpeedSetting;
      }
      controls.update(dt);

      if (controls.resetRequested) {
        controls.resetRequested = false;
        const target = world.spawn ?? { x: 0, z: 0 };
        const chunkX = Math.floor(target.x / 16);
        const chunkZ = Math.floor(target.z / 16);
        const data = chunkData.get(key(chunkX, chunkZ));
        let ground = 80;
        if (data) {
          const localX = ((target.x % 16) + 16) % 16;
          const localZ = ((target.z % 16) + 16) % 16;
          ground = data.surface[localX * 16 + localZ] + 8;
        }
        controls.setPosition(target.x, ground, target.z);
      }

      planClock += dt;
      if (planClock > 0.2) {
        planClock = 0;
        planChunks();
        refreshStructures();
      }
      lodClock += dt;
      if (lodClock > 0.5) {
        lodClock = 0;
        planLod();
      }
      processQueue();
      processDirty();

      const perf = settingsRef.current.performance;
      const ratio = Math.min(window.devicePixelRatio || 1, perf.maxPixelRatio);
      if (Math.abs(renderer.getPixelRatio() - ratio) > 0.01) renderer.setPixelRatio(ratio);
      if (renderer.shadowMap.enabled !== perf.shadows) {
        renderer.shadowMap.enabled = perf.shadows;
        sun.castShadow = perf.shadows;
        for (const mesh of solidMeshes) {
          mesh.castShadow = perf.shadows;
          mesh.receiveShadow = perf.shadows;
        }
      }
      // Fog must reach past the distant ring, or the LOD terrain is painted
      // fully fogged and looks like a flat band on the horizon.
      const fogNear = perf.renderDistance * 10;
      const fogFar = perf.distantTerrain ? Math.max(perf.renderDistance * 22, perf.farDistance) : perf.renderDistance * 22;
      if (perf.fog && !scene.fog) {
        scene.fog = new THREE.Fog(HORIZON[dimension], fogNear, fogFar);
      } else if (!perf.fog && scene.fog) {
        scene.fog = null;
      } else if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = fogNear;
        scene.fog.far = fogFar;
      }

      // New LOD tiles fade in over half a second instead of popping in.
      for (const tile of lodTiles.values()) {
        const age = (now - tile.addedAt) / 600;
        const opacity = Math.min(1, Math.max(0, age));
        tile.solidMaterial.opacity = opacity;
        tile.waterMaterial.opacity = opacity * 0.82;
        if (opacity >= 1 && tile.solidMaterial.transparent) tile.solidMaterial.transparent = false;
      }

      sun.position.set(camera.position.x + 120, camera.position.y + 220, camera.position.z + 80);
      sun.target.position.copy(camera.position);
      updateLabelScales([structureMarkers, waypointMarkers, playerMarkers], camera.position);
      atlas?.animate(now / 1000);

      renderer.render(scene, camera);
      frames++;
      fpsWindow += dt;
      if (fpsWindow >= 0.5) {
        fps = frames / fpsWindow;
        frames = 0;
        fpsWindow = 0;
        emitStats();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      apiRef.current = null;
      setLocked(false);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      controls.dispose();
      lodDead = true;
      window.clearInterval(liveTimer);
      for (const tile of lodTiles.values()) disposeLodTile(tile);
      lodTiles.clear();
      for (const object of chunkObjects.values()) disposeChunkObject(object);
      chunkObjects.clear();
      chunkData.clear();
      verifiedKeys.clear();
      disposeMarkers(structureMarkers);
      disposeMarkers(waypointMarkers);
      disposeMarkers(playerMarkers);
      propsRef.current.onHoverBlock?.(null);
      atlas?.dispose();
      solidMaterial.dispose();
      waterMaterial.dispose();
      skyTexture.dispose();
      hoverBox.geometry.dispose();
      (hoverBox.material as THREE.Material).dispose();
      grid.geometry.dispose();
      gridMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      scene.clear();
      canvas.remove();
      propsRef.current.onTextureInfo?.(null);
    };
    // The scene is rebuilt from scratch when the world or dimension changes.
  }, [worldKey, dimension]);

  useEffect(() => {
    apiRef.current?.setWaypoints(waypoints);
  }, [waypoints]);

  useEffect(() => {
    apiRef.current?.setPlayers(players);
  }, [players]);

  useEffect(() => {
    apiRef.current?.setLabels(labels);
  }, [labels]);

  useEffect(() => {
    apiRef.current?.setStructureVisibility(structureVisibility);
  }, [structureVisibility]);

  // Switching texture style in Settings repaints the open scene in place; the
  // world, camera and loaded chunks stay where they are.
  useEffect(() => {
    apiRef.current?.setTextureStyle(textureStyle);
  }, [textureStyle]);

  useEffect(() => {
    apiRef.current?.setCaves(caves);
  }, [caves]);

  useEffect(() => {
    apiRef.current?.setTrees(trees);
  }, [trees]);

  useEffect(() => {
    apiRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    if (rebuildNonce > 0) apiRef.current?.rebuild();
  }, [rebuildNonce]);

  useEffect(() => {
    if (!teleport) return;
    if (teleport.near) apiRef.current?.flyTo(teleport.x, teleport.y, teleport.z);
    else apiRef.current?.teleport(teleport.x, teleport.y, teleport.z);
  }, [teleport]);

  return (
    <div className="viewer-stage" ref={containerRef}>
      {!error && !contextLost && mode === 'fly' && !locked && (
        <button className="viewer-look-hint" onClick={() => apiRef.current?.lock()} type="button">
          <span className="viewer-look-mouse" aria-hidden="true" />
          <span>
            Click to look around
            <span className="viewer-look-sub">Right-click works too · Esc releases the mouse</span>
          </span>
        </button>
      )}
      {locked && <div className="viewer-crosshair" aria-hidden="true" />}
      {locked && (
        <div className="viewer-look-state">
          Mouse look · <kbd>Esc</kbd> to release
        </div>
      )}
      {error && (
        <div className="viewer-overlay">
          <div className="viewer-overlay-card">
            <strong>3D view unavailable</strong>
            <p className="hint">{error}</p>
          </div>
        </div>
      )}
      {contextLost && (
        <div className="viewer-overlay">
          <div className="viewer-overlay-card">
            <strong>Graphics context lost</strong>
            <p className="hint">The GPU dropped this view. Reload the page to rebuild the scene.</p>
            <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
          </div>
        </div>
      )}
    </div>
  );
}

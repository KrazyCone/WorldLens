import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Dimension, StructureMarker, Waypoint } from '../../../shared/types';
import { STRUCTURES } from '../../../shared/structures';
import { useApp } from '../../state/store';
import { provider } from '../../world/provider';
import type { ChunkTerrain } from '../../engine/client';
import { ViewerControls, type CameraMode } from './controls';
import { createStructureMarkers, createWaypointMarkers, disposeMarkers, updateLabelScales, type MarkerHandle } from './markers';
import { buildChunkGeometry, type NeighborChunks } from './terrain';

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
}

interface ViewerProps {
  worldKey: string;
  dimension: Dimension;
  caves: boolean;
  mode: CameraMode;
  rebuildNonce: number;
  teleport: { x: number; y: number; z: number; nonce: number } | null;
  onCreateWaypoint: (point: { x: number; y: number; z: number }) => void;
  onSelectStructure: (structure: StructureMarker | null) => void;
  onStats: (stats: ViewerStats) => void;
  onModeChange: (mode: CameraMode) => void;
}

interface ViewerApi {
  setWaypoints: (waypoints: Waypoint[]) => void;
  setCaves: (enabled: boolean) => void;
  teleport: (x: number, y: number, z: number) => void;
  setMode: (mode: CameraMode) => void;
  reset: () => void;
  rebuild: () => void;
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
  caves,
  mode,
  rebuildNonce,
  teleport,
  onCreateWaypoint,
  onSelectStructure,
  onStats,
  onModeChange,
}: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ViewerApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const propsRef = useRef({
    onCreateWaypoint,
    onSelectStructure,
    onStats,
    onModeChange,
    teleport,
  });
  propsRef.current = { onCreateWaypoint, onSelectStructure, onStats, onModeChange, teleport };
  const settings = useApp((state) => state.settings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const waypoints = useApp((state) => state.waypoints);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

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
    grid.position.y = dimension === 'overworld' ? 0 : 0;
    scene.add(grid);

    const solidMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide });
    const waterMaterial = new THREE.MeshPhongMaterial({
      color: 0x3b74d6,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      shininess: 80,
      side: THREE.DoubleSide,
    });

    const chunkData = new Map<string, ChunkTerrain>();
    const chunkObjects = new Map<string, ChunkObject>();
    const inFlight = new Set<string>();
    const missing = new Set<string>();
    const queue: { cx: number; cz: number; distance: number }[] = [];
    const solidMeshes: THREE.Mesh[] = [];
    let structureMarkers: MarkerHandle | null = null;
    let waypointMarkers: MarkerHandle | null = null;
    let structureSprites: THREE.Sprite[] = [];
    let needsInitialFocus = true;
    let lastStructureFetch = { x: Number.NaN, z: Number.NaN, at: 0 };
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
    controls.setPosition(spawn.x, 72, spawn.z);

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
      const geometry = buildChunkGeometry(data, neighbors, biomeNames, dimension, { caves: cavesEnabled });

      disposeChunkObject(chunkObjects.get(chunkKey));
      const object: ChunkObject = { triangles: geometry.triangles };

      if (geometry.solid) {
        const buffer = new THREE.BufferGeometry();
        buffer.setAttribute('position', new THREE.BufferAttribute(geometry.solid.positions, 3));
        buffer.setAttribute('normal', new THREE.BufferAttribute(geometry.solid.normals, 3));
        buffer.setAttribute('color', new THREE.BufferAttribute(geometry.solid.colors, 3));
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
        buffer.computeBoundingSphere();
        const mesh = new THREE.Mesh(buffer, waterMaterial);
        mesh.position.set(cx * 16, 0, cz * 16);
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
          chunkData.set(chunkKey, chunk);
          setError(null);
          rebuildAround(cx, cz);
        })
        .catch((caught: unknown) => {
          if (!alive) return;
          inFlight.delete(chunkKey);
          missing.add(chunkKey);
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

    function refreshStructures(force = false) {
      const now = performance.now();
      const moved = Math.hypot(camera.position.x - lastStructureFetch.x, camera.position.z - lastStructureFetch.z);
      if (!force && now - lastStructureFetch.at < 1500) return;
      if (!force && moved < 128) return;
      lastStructureFetch = { x: camera.position.x, z: camera.position.z, at: now };
      const types = STRUCTURES.filter((structure) => structure.dimension === dimension).map((structure) => structure.type);
      const radius = Math.max(192, performanceSettings().renderDistance * 16 * 1.4);
      void world
        .structures({
          dimension,
          types,
          centerX: camera.position.x,
          centerZ: camera.position.z,
          radiusBlocks: radius,
          limit: 80,
        })
        .then((structures) => {
          if (!alive) return;
          disposeMarkers(structureMarkers);
          structureMarkers = createStructureMarkers(structures);
          structureSprites = structureMarkers.pickables;
          scene.add(structureMarkers.group);
        })
        .catch(() => undefined);
    }

    function rebuildAll() {
      for (const chunkKey of chunkObjects.keys()) dirty.add(chunkKey);
    }

    apiRef.current = {
      setWaypoints: (list) => {
        disposeMarkers(waypointMarkers);
        waypointMarkers = createWaypointMarkers(list.filter((waypoint) => waypoint.dimension === dimension));
        scene.add(waypointMarkers.group);
      },
      setCaves: (enabled) => {
        if (cavesEnabled === enabled) return;
        cavesEnabled = enabled;
        rebuildAll();
      },
      teleport: (x, y, z) => controls.setPosition(x, y, z),
      setMode: (nextMode) => controls.setMode(nextMode),
      reset: () => {
        controls.resetRequested = true;
      },
      rebuild: () => rebuildAll(),
    };
    apiRef.current.setWaypoints(waypoints);

    let pointerTimer = 0;
    const onPointerMove = (event: PointerEvent) => {
      if (pointerTimer) return;
      pointerTimer = window.setTimeout(() => {
        pointerTimer = 0;
        const hit = raycast(event.clientX, event.clientY, solidMeshes)[0];
        if (!hit) {
          hoverBox.visible = false;
          return;
        }
        const chunkX = Math.floor(hit.point.x / 16);
        const chunkZ = Math.floor(hit.point.z / 16);
        const data = chunkData.get(key(chunkX, chunkZ));
        if (!data) {
          hoverBox.visible = false;
          return;
        }
        hoverBox.box.min.set(chunkX * 16, data.minY, chunkZ * 16);
        hoverBox.box.max.set(chunkX * 16 + 16, data.minY + data.height, chunkZ * 16 + 16);
        hoverBox.visible = true;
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

    let last = performance.now();
    let frames = 0;
    let fpsWindow = 0;
    let fps = 0;
    let lastCameraSpeedSetting = settingsRef.current.cameraSpeed;

    const emitStats = () => {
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
      });
    };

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
      if (perf.fog && !scene.fog) {
        scene.fog = new THREE.Fog(HORIZON[dimension], perf.renderDistance * 10, perf.renderDistance * 22);
      } else if (!perf.fog && scene.fog) {
        scene.fog = null;
      } else if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = perf.renderDistance * 10;
        scene.fog.far = perf.renderDistance * 22;
      }

      sun.position.set(camera.position.x + 120, camera.position.y + 220, camera.position.z + 80);
      sun.target.position.copy(camera.position);
      updateLabelScales([structureMarkers, waypointMarkers], camera.position);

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
      controls.dispose();
      for (const object of chunkObjects.values()) disposeChunkObject(object);
      chunkObjects.clear();
      chunkData.clear();
      disposeMarkers(structureMarkers);
      disposeMarkers(waypointMarkers);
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
    };
    // The scene is rebuilt from scratch when the world or dimension changes.
  }, [worldKey, dimension]);

  useEffect(() => {
    apiRef.current?.setWaypoints(waypoints);
  }, [waypoints]);

  useEffect(() => {
    apiRef.current?.setCaves(caves);
  }, [caves]);

  useEffect(() => {
    apiRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    if (rebuildNonce > 0) apiRef.current?.rebuild();
  }, [rebuildNonce]);

  useEffect(() => {
    if (!teleport) return;
    apiRef.current?.teleport(teleport.x, teleport.y, teleport.z);
  }, [teleport]);

  return (
    <div className="viewer-stage" ref={containerRef}>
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

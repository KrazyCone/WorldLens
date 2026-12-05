import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Hit } from './types';

export interface OreCloudHandle {
  focus: (hit: Hit) => void;
  frameAll: () => void;
}

interface Props {
  hits: Hit[];
  selected: Hit | null;
  onSelect: (hit: Hit | null) => void;
  centerX: number;
  centerZ: number;
  radiusChunks: number;
  minY: number;
  maxY: number;
  sliceMax: number;
  showGrid: boolean;
}

interface HoverState {
  hit: Hit;
  left: number;
  top: number;
}

function buildBoxLines(
  origin: THREE.Vector3,
  centerX: number,
  centerZ: number,
  radiusChunks: number,
  minY: number,
  maxY: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const chunkCount = (radiusChunks * 2 + 1) ** 2;
  const cx0 = Math.floor(centerX / 16) - radiusChunks;
  const cz0 = Math.floor(centerZ / 16) - radiusChunks;
  const y0 = minY - origin.y;
  const y1 = maxY - origin.y;

  const pushBox = (x0: number, z0: number) => {
    const ax = x0 * 16 - origin.x;
    const az = z0 * 16 - origin.z;
    const bx = ax + 16;
    const bz = az + 16;
    // bottom
    positions.push(ax, y0, az, bx, y0, az, bx, y0, az, bx, y0, bz, bx, y0, bz, ax, y0, bz, ax, y0, bz, ax, y0, az);
    // top
    positions.push(ax, y1, az, bx, y1, az, bx, y1, az, bx, y1, bz, bx, y1, bz, ax, y1, bz, ax, y1, bz, ax, y1, az);
    // verticals
    positions.push(ax, y0, az, ax, y1, az, bx, y0, az, bx, y1, az, bx, y0, bz, bx, y1, bz, ax, y0, bz, ax, y1, bz);
  };

  if (chunkCount <= 400) {
    const size = radiusChunks * 2 + 1;
    for (let dx = 0; dx < size; dx++) {
      for (let dz = 0; dz < size; dz++) pushBox(cx0 + dx, cz0 + dz);
    }
  } else {
    const x0 = cx0 * 16;
    const z0 = cz0 * 16;
    const x1 = x0 + (radiusChunks * 2 + 1) * 16;
    const z1 = z0 + (radiusChunks * 2 + 1) * 16;
    const ax = x0 - origin.x;
    const az = z0 - origin.z;
    const bx = x1 - origin.x;
    const bz = z1 - origin.z;
    positions.push(ax, y0, az, bx, y0, az, bx, y0, az, bx, y0, bz, bx, y0, bz, ax, y0, bz, ax, y0, bz, ax, y0, az);
    positions.push(ax, y1, az, bx, y1, az, bx, y1, az, bx, y1, bz, bx, y1, bz, ax, y1, bz, ax, y1, bz, ax, y1, az);
    positions.push(ax, y0, az, ax, y1, az, bx, y0, az, bx, y1, az, bx, y0, bz, bx, y1, bz, ax, y0, bz, ax, y1, bz);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export const OreCloud = forwardRef<OreCloudHandle, Props>(function OreCloud(props, ref) {
  const { hits, selected, sliceMax } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const gridRef = useRef<THREE.LineSegments | null>(null);
  const selectionRef = useRef<THREE.LineSegments | null>(null);
  const visibleRef = useRef<Hit[]>([]);
  const originRef = useRef(new THREE.Vector3());
  const onSelectRef = useRef(props.onSelect);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  onSelectRef.current = props.onSelect;

  originRef.current.set(props.centerX, (props.minY + props.maxY) / 2, props.centerZ);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'WebGL is not available.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(55, (container.clientWidth || 1) / (container.clientHeight || 1), 0.5, 20000);
    camera.position.set(160, 130, 160);
    cameraRef.current = camera;
    scene.add(camera);

    scene.add(new THREE.AmbientLight(0xffffff, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(1, 1.7, 0.8);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 0.5);
    rim.position.set(-1, 0.4, -1);
    scene.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.rotateSpeed = 0.65;
    controls.panSpeed = 0.8;
    controls.zoomSpeed = 0.9;
    controls.maxDistance = 4000;
    controls.minDistance = 4;
    controls.target.set(0, 0, 0);
    controls.update();
    controlsRef.current = controls;
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());

    const selection = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(2.2, 2.2, 2.2)),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }),
    );
    selection.visible = false;
    scene.add(selection);
    selectionRef.current = selection;

    const raycaster = new THREE.Raycaster();
    let dragging = false;
    let lastHover = 0;
    let down: { x: number; y: number } | null = null;

    const onStart = () => {
      dragging = true;
      setHover(null);
    };
    const onEnd = () => {
      dragging = false;
    };
    controls.addEventListener('start', onStart);
    controls.addEventListener('end', onEnd);

    const pick = (clientX: number, clientY: number): Hit | null => {
      const mesh = meshRef.current;
      if (!mesh) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const intersections = raycaster.intersectObject(mesh, false);
      const instance = intersections[0]?.instanceId;
      if (instance == null) return null;
      return visibleRef.current[instance] ?? null;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (dragging) return;
      const now = performance.now();
      if (now - lastHover < 70) return;
      lastHover = now;
      const hit = pick(event.clientX, event.clientY);
      if (!hit) {
        setHover(null);
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      setHover({ hit, left: event.clientX - rect.left + 14, top: event.clientY - rect.top + 12 });
    };

    const onPointerDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY };
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!down || event.button !== 0) return;
      const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
      down = null;
      if (moved > 5) return;
      onSelectRef.current(pick(event.clientX, event.clientY));
    };
    const onLeave = () => setHover(null);

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onLeave);

    const resize = () => {
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let frame = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      controls.removeEventListener('start', onStart);
      controls.removeEventListener('end', onEnd);
      controls.dispose();
      if (meshRef.current) {
        scene.remove(meshRef.current);
        meshRef.current.geometry.dispose();
        (meshRef.current.material as THREE.Material).dispose();
        meshRef.current = null;
      }
      if (gridRef.current) {
        scene.remove(gridRef.current);
        gridRef.current.geometry.dispose();
        (gridRef.current.material as THREE.Material).dispose();
        gridRef.current = null;
      }
      selectionRef.current?.geometry.dispose();
      (selectionRef.current?.material as THREE.Material | undefined)?.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) container.removeChild(renderer.domElement);
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (gridRef.current) {
      scene.remove(gridRef.current);
      gridRef.current.geometry.dispose();
      (gridRef.current.material as THREE.Material).dispose();
      gridRef.current = null;
    }
    const origin = originRef.current;
    const geometry = buildBoxLines(origin, props.centerX, props.centerZ, props.radiusChunks, props.minY, props.maxY);
    const material = new THREE.LineBasicMaterial({ color: 0x5f7f9f, transparent: true, opacity: 0.18 });
    const grid = new THREE.LineSegments(geometry, material);
    grid.renderOrder = -1;
    scene.add(grid);
    gridRef.current = grid;
  }, [props.centerX, props.centerZ, props.radiusChunks, props.minY, props.maxY]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const build = () => {
      const visible = hits.filter((hit) => hit.y <= sliceMax);
      visibleRef.current = visible;
      if (meshRef.current) {
        scene.remove(meshRef.current);
        meshRef.current.geometry.dispose();
        (meshRef.current.material as THREE.Material).dispose();
        meshRef.current.dispose?.();
        meshRef.current = null;
      }
      if (!visible.length) return;

      const geometry = new THREE.BoxGeometry(0.94, 0.94, 0.94);
      const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const mesh = new THREE.InstancedMesh(geometry, material, visible.length);
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      const origin = originRef.current;
      for (let index = 0; index < visible.length; index++) {
        const hit = visible[index];
        dummy.position.set(hit.x - origin.x + 0.5, hit.y - origin.y + 0.5, hit.z - origin.z + 0.5);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        color.setStyle(`rgb(${hit.color[0]},${hit.color[1]},${hit.color[2]})`);
        mesh.setColorAt(index, color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
      meshRef.current = mesh;
    };
    const timer = window.setTimeout(build, 40);
    return () => window.clearTimeout(timer);
  }, [hits, sliceMax, props.centerX, props.centerZ, props.minY, props.maxY]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = props.showGrid;
  }, [props.showGrid, props.centerX, props.centerZ, props.radiusChunks, props.minY, props.maxY]);

  useEffect(() => {
    if (selectionRef.current) {
      selectionRef.current.visible = !!selected;
      if (selected) {
        const origin = originRef.current;
        selectionRef.current.position.set(selected.x - origin.x + 0.5, selected.y - origin.y + 0.5, selected.z - origin.z + 0.5);
      }
    }
  }, [selected, hits, props.centerX, props.centerZ, props.minY, props.maxY]);

  useEffect(() => {
    const controls = controlsRef.current;
    const camera = cameraRef.current;
    if (!controls || !camera) return;
    const radius = Math.max(48, Math.min(1600, props.radiusChunks * 16));
    const target = new THREE.Vector3(
      props.centerX - originRef.current.x,
      Math.min(48, (props.maxY - props.minY) / 4),
      props.centerZ - originRef.current.z,
    );
    camera.position.set(target.x + radius * 0.85, target.y + radius * 0.75, target.z + radius * 0.85);
    controls.target.copy(target);
    controls.update();
  }, [hits, props.radiusChunks, props.centerX, props.centerZ, props.minY, props.maxY]);

  useImperativeHandle(
    ref,
    () => ({
      focus: (hit: Hit) => {
        const controls = controlsRef.current;
        const camera = cameraRef.current;
        if (!controls || !camera) return;
        const origin = originRef.current;
        const target = new THREE.Vector3(hit.x - origin.x + 0.5, hit.y - origin.y + 0.5, hit.z - origin.z + 0.5);
        controls.target.copy(target);
        camera.position.copy(target).add(new THREE.Vector3(22, 16, 22));
        controls.update();
      },
      frameAll: () => {
        const controls = controlsRef.current;
        const camera = cameraRef.current;
        if (!controls || !camera) return;
        const radius = Math.max(48, Math.min(1600, props.radiusChunks * 16));
        camera.position.set(radius * 0.85, radius * 0.75, radius * 0.85);
        controls.target.set(0, 0, 0);
        controls.update();
      },
    }),
    [props.radiusChunks],
  );

  return (
    <div className="xray-cloud" ref={containerRef}>
      {failed && (
        <div className="xray-cloud-error">
          <strong>3D view unavailable.</strong>
          <span>{failed}</span>
          <span>The cross-section view still shows the scan results.</span>
        </div>
      )}
      <div className="xray-hint no-select">Drag to orbit · right-drag to pan · wheel to zoom</div>
      {hover && (
        <div className="xray-hover" style={{ left: hover.left, top: hover.top }}>
          <span className="xray-dot" style={{ background: `rgb(${hover.hit.color.join(',')})` }} />
          <strong>{hover.hit.label}</strong>
          <span className="mono">
            {hover.hit.x}, {hover.hit.y}, {hover.hit.z}
          </span>
        </div>
      )}
    </div>
  );
});

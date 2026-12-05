import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from './types';

interface PrintPreviewProps {
  mesh: MeshData | null;
  scale: number;
  bed: { x: number; y: number; z: number };
  wireframe: boolean;
  resetSignal: number;
}

export function PrintPreview({ mesh, scale, bed, wireframe, resetSignal }: PrintPreviewProps) {
  const container = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const objectRef = useRef<THREE.Mesh | null>(null);
  const bedRef = useRef<THREE.Group | null>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 20000);
    camera.position.set(260, 220, 320);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 12000;
    controls.minDistance = 1;
    controls.target.set(0, 40, 0);

    scene.add(new THREE.HemisphereLight(0xd7e8ff, 0x1a1f26, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(180, 320, 140);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9fc9ff, 0.65);
    fill.position.set(-220, 120, -180);
    scene.add(fill);

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      flatShading: true,
      wireframe: false,
    });
    materialRef.current = material;

    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;
    controlsRef.current = controls;

    const resize = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    let raf = 0;
    const animate = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      if (objectRef.current) {
        objectRef.current.geometry.dispose();
        scene.remove(objectRef.current);
        objectRef.current = null;
      }
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      materialRef.current = null;
    };
  }, []);

  useEffect(() => {
    const material = materialRef.current;
    if (material) material.wireframe = wireframe;
  }, [wireframe]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (objectRef.current) {
      scene.remove(objectRef.current);
      objectRef.current.geometry.dispose();
      objectRef.current = null;
    }
    if (!mesh || mesh.indices.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i] * scale;
      const y = mesh.positions[i + 1] * scale;
      const z = mesh.positions[i + 2] * scale;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const positions = new Float32Array(mesh.positions.length);
    const colors = new Float32Array((mesh.colors.length / 3) * 3);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      positions[i] = mesh.positions[i] * scale - centerX;
      positions[i + 1] = mesh.positions[i + 1] * scale - minY;
      positions[i + 2] = mesh.positions[i + 2] * scale - centerZ;
      colors[i] = (mesh.colors[i] ?? 128) / 255;
      colors[i + 1] = (mesh.colors[i + 1] ?? 128) / 255;
      colors[i + 2] = (mesh.colors[i + 2] ?? 128) / 255;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingSphere();
    const material = materialRef.current;
    if (!material) {
      geometry.dispose();
      return;
    }
    const object = new THREE.Mesh(geometry, material);
    object.name = 'worldlens-model';
    scene.add(object);
    objectRef.current = object;
  }, [mesh, scale]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (bedRef.current) {
      scene.remove(bedRef.current);
      bedRef.current.traverse((child) => {
        const object = child as THREE.Mesh | THREE.Line;
        object.geometry?.dispose();
        const material = object.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
        else material?.dispose();
      });
      bedRef.current = null;
    }
    const group = new THREE.Group();
    const width = Math.max(10, bed.x);
    const depth = Math.max(10, bed.y);
    const height = Math.max(10, bed.z);
    const points = [
      new THREE.Vector3(-width / 2, 0, -depth / 2),
      new THREE.Vector3(width / 2, 0, -depth / 2),
      new THREE.Vector3(width / 2, 0, depth / 2),
      new THREE.Vector3(-width / 2, 0, depth / 2),
      new THREE.Vector3(-width / 2, 0, -depth / 2),
    ];
    const bedGeometry = new THREE.BufferGeometry().setFromPoints(points);
    const bedMaterial = new THREE.LineBasicMaterial({ color: 0x3fbf8f, transparent: true, opacity: 0.85 });
    group.add(new THREE.Line(bedGeometry, bedMaterial));

    const postPoints: THREE.Vector3[] = [];
    for (const [x, z] of [
      [-width / 2, -depth / 2],
      [width / 2, -depth / 2],
      [width / 2, depth / 2],
      [-width / 2, depth / 2],
    ]) {
      postPoints.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, height, z));
    }
    const postGeometry = new THREE.BufferGeometry().setFromPoints(postPoints);
    const postMaterial = new THREE.LineDashedMaterial({ color: 0x3fbf8f, transparent: true, opacity: 0.22, dashSize: 6, gapSize: 6 });
    const posts = new THREE.LineSegments(postGeometry, postMaterial);
    posts.computeLineDistances();
    group.add(posts);

    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshBasicMaterial({ color: 0x3fbf8f, transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false }),
    );
    plane.rotation.x = -Math.PI / 2;
    group.add(plane);
    scene.add(group);
    bedRef.current = group;
  }, [bed.x, bed.y, bed.z]);

  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !mesh) return;
    const size = Math.max(mesh.width * scale, mesh.depth * scale, mesh.height * scale);
    const distance = Math.max(12, size * 1.75);
    controls.target.set(0, (mesh.height * scale) / 2, 0);
    camera.position.set(distance * 0.62, (mesh.height * scale) / 2 + distance * 0.55, distance * 0.75);
    camera.near = Math.max(0.05, distance / 2000);
    camera.far = distance * 12;
    camera.updateProjectionMatrix();
    controls.update();
  }, [resetSignal, mesh, scale]);

  return <div className="print-preview" ref={container} aria-label="3D model preview" />;
}

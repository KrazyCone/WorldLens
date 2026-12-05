import type { MeshData, MeshValidation } from './types';

class DisjointSet {
  private parent: Int32Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    for (let i = 0; i < size; i++) this.parent[i] = i;
  }

  find(value: number): number {
    let root = value;
    while (this.parent[root] !== root) root = this.parent[root];
    let current = value;
    while (this.parent[current] !== current) {
      const next = this.parent[current];
      this.parent[current] = root;
      current = next;
    }
    return root;
  }

  union(a: number, b: number) {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent[rootB] = rootA;
  }
}

const EDGE_STRIDE = 67_108_864;

/**
 * Checks closed-surface and manifold properties. Vertices are compared by
 * position rather than by index, because the mesher duplicates corner
 * vertices at colour seams. Every geometric edge of a closed surface must be
 * used by exactly two triangles.
 */
export function validateMesh(mesh: MeshData): MeshValidation {
  const triangles = mesh.indices.length / 3;
  const vertexCount = mesh.positions.length / 3;
  const reasons: string[] = [];
  if (triangles === 0) {
    return {
      triangles: 0,
      vertices: vertexCount,
      blocks: mesh.voxelCount,
      watertight: false,
      shells: 0,
      nonManifoldEdges: 0,
      degenerate: 0,
      ok: false,
      reasons: ['The selection does not contain any solid blocks.'],
    };
  }
  if (vertexCount >= EDGE_STRIDE) {
    reasons.push('Model has too many vertices for the manifold check.');
  }

  const canonical = new Int32Array(vertexCount);
  const positionMap = new Map<string, number>();
  let canonicalCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    const key = `${Math.round(mesh.positions[i * 3] * 1000)},${Math.round(mesh.positions[i * 3 + 1] * 1000)},${Math.round(mesh.positions[i * 3 + 2] * 1000)}`;
    let index = positionMap.get(key);
    if (index == null) {
      index = canonicalCount++;
      positionMap.set(key, index);
    }
    canonical[i] = index;
  }
  if (canonicalCount >= EDGE_STRIDE) {
    return {
      triangles,
      vertices: vertexCount,
      blocks: mesh.voxelCount,
      watertight: false,
      shells: 0,
      nonManifoldEdges: 0,
      degenerate: 0,
      ok: false,
      reasons: [...reasons, 'Model has too many unique corners for the manifold check.'],
    };
  }

  const edgeCounts = new Map<number, number>();
  const edgeOwner = new Map<number, number>();
  const disjoint = new DisjointSet(triangles);
  let degenerate = 0;
  let nonManifoldEdges = 0;
  const edge = (a: number, b: number) => (a < b ? a * EDGE_STRIDE + b : b * EDGE_STRIDE + a);

  for (let triangle = 0; triangle < triangles; triangle++) {
    const a = canonical[mesh.indices[triangle * 3]];
    const b = canonical[mesh.indices[triangle * 3 + 1]];
    const c = canonical[mesh.indices[triangle * 3 + 2]];
    if (a === b || b === c || a === c) {
      degenerate++;
      continue;
    }
    for (const key of [edge(a, b), edge(b, c), edge(c, a)]) {
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      const owner = edgeOwner.get(key);
      if (owner == null) edgeOwner.set(key, triangle);
      else disjoint.union(owner, triangle);
    }
  }

  for (const count of edgeCounts.values()) {
    if (count !== 2) nonManifoldEdges++;
  }

  const roots = new Set<number>();
  for (let triangle = 0; triangle < triangles; triangle++) roots.add(disjoint.find(triangle));

  if (degenerate > 0) reasons.push(`${degenerate} degenerate triangles.`);
  if (nonManifoldEdges > 0) reasons.push(`${nonManifoldEdges} edges are not shared by exactly two faces.`);
  if (triangles > 1_500_000) reasons.push('Model is very large; consider a smaller selection or a lower Y range.');

  const watertight = nonManifoldEdges === 0 && degenerate === 0;
  if (!watertight) reasons.push('The model is not closed, so it is not printable as a solid.');
  return {
    triangles,
    vertices: vertexCount,
    blocks: mesh.voxelCount,
    watertight,
    shells: roots.size,
    nonManifoldEdges,
    degenerate,
    ok: watertight && triangles > 0,
    reasons,
  };
}

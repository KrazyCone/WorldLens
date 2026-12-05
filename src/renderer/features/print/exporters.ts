import { createZip } from './zip';
import type { ExportFormatId, MeshData, Rgb } from './types';

export interface ExportOutput {
  primary: { extension: string; bytes: Uint8Array };
  extras: { extension: string; bytes: Uint8Array }[];
  mime: string;
}

function scaledPositions(mesh: MeshData, scale: number): Float32Array {
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = mesh.positions[i] * scale;
  return positions;
}

function triangleNormal(
  positions: Float32Array,
  ia: number,
  ib: number,
  ic: number,
): [number, number, number] {
  const ax = positions[ia * 3];
  const ay = positions[ia * 3 + 1];
  const az = positions[ia * 3 + 2];
  const ux = positions[ib * 3] - ax;
  const uy = positions[ib * 3 + 1] - ay;
  const uz = positions[ib * 3 + 2] - az;
  const vx = positions[ic * 3] - ax;
  const vy = positions[ic * 3 + 1] - ay;
  const vz = positions[ic * 3 + 2] - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  if (length > 0) {
    nx /= length;
    ny /= length;
    nz /= length;
  }
  return [nx, ny, nz];
}

export function toBinarySTL(mesh: MeshData, scale: number): Uint8Array {
  const positions = scaledPositions(mesh, scale);
  const triangles = mesh.indices.length / 3;
  const bytes = new Uint8Array(84 + triangles * 50);
  const view = new DataView(bytes.buffer);
  const header = new TextEncoder().encode('WorldLens binary STL');
  bytes.set(header.subarray(0, 80), 0);
  view.setUint32(80, triangles, true);
  let offset = 84;
  for (let t = 0; t < triangles; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    const normal = triangleNormal(positions, a, b, c);
    view.setFloat32(offset, normal[0], true);
    view.setFloat32(offset + 4, normal[1], true);
    view.setFloat32(offset + 8, normal[2], true);
    offset += 12;
    for (const index of [a, b, c]) {
      view.setFloat32(offset, positions[index * 3], true);
      view.setFloat32(offset + 4, positions[index * 3 + 1], true);
      view.setFloat32(offset + 8, positions[index * 3 + 2], true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return bytes;
}

export function toAsciiSTL(mesh: MeshData, scale: number): string {
  const positions = scaledPositions(mesh, scale);
  const triangles = mesh.indices.length / 3;
  const lines: string[] = ['solid worldlens'];
  for (let t = 0; t < triangles; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    const normal = triangleNormal(positions, a, b, c);
    lines.push(`  facet normal ${normal[0].toFixed(6)} ${normal[1].toFixed(6)} ${normal[2].toFixed(6)}`);
    lines.push('    outer loop');
    for (const index of [a, b, c]) {
      lines.push(
        `      vertex ${positions[index * 3].toFixed(6)} ${positions[index * 3 + 1].toFixed(6)} ${positions[index * 3 + 2].toFixed(6)}`,
      );
    }
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push('endsolid worldlens');
  return lines.join('\n');
}

interface WeldedMesh {
  positions: Float32Array;
  indices: Uint32Array;
  triangleMaterial: Uint16Array;
}

/**
 * 3MF and OBJ assign materials per face, so their vertex list can be welded by
 * position. That keeps the exported index topology closed even where the
 * mesher split vertices for per-vertex colours.
 */
function weldByPosition(mesh: MeshData): WeldedMesh {
  const map = new Map<string, number>();
  const positions: number[] = [];
  const indices = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < mesh.indices.length; i++) {
    const original = mesh.indices[i] * 3;
    const x = mesh.positions[original];
    const y = mesh.positions[original + 1];
    const z = mesh.positions[original + 2];
    const key = `${x},${y},${z}`;
    let index = map.get(key);
    if (index == null) {
      index = positions.length / 3;
      positions.push(x, y, z);
      map.set(key, index);
    }
    indices[i] = index;
  }
  return { positions: new Float32Array(positions), indices, triangleMaterial: mesh.triangleMaterial };
}

function hexColor(rgb: Rgb): string {
  return `#${rgb.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function to3MF(mesh: MeshData, scale: number, title = 'WorldLens'): Uint8Array {
  const welded = weldByPosition(mesh);
  const positions = new Float32Array(welded.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = welded.positions[i] * scale;
  const materials = mesh.materials.length ? mesh.materials : ([[128, 128, 128]] as Rgb[]);
  const hasMaterials = mesh.materials.length > 1;
  const vertexLines: string[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    vertexLines.push(
      `          <vertex x="${positions[i].toFixed(3)}" y="${positions[i + 1].toFixed(3)}" z="${positions[i + 2].toFixed(3)}"/>`,
    );
  }
  const triangleLines: string[] = [];
  const triangles = welded.indices.length / 3;
  for (let t = 0; t < triangles; t++) {
    const material = hasMaterials ? (mesh.triangleMaterial[t] ?? 0) : 0;
    const base = `          <triangle v1="${welded.indices[t * 3]}" v2="${welded.indices[t * 3 + 1]}" v3="${welded.indices[t * 3 + 2]}"`;
    triangleLines.push(hasMaterials ? `${base} pid="1" p1="${material}"/>` : `${base}/>`);
  }
  const baseMaterials = materials
    .map((rgb, index) => `      <base name="${xmlEscape(`WorldLens ${index + 1}`)}" displaycolor="${hexColor(rgb).toUpperCase()}"/>`)
    .join('\n');

  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">${xmlEscape(title)}</metadata>
  <metadata name="Application">WorldLens</metadata>
  <resources>
    <basematerials id="1">
${baseMaterials}
    </basematerials>
    <object id="2" name="${xmlEscape(title)}" type="model">
      <mesh>
        <vertices>
${vertexLines.join('\n')}
        </vertices>
        <triangles>
${triangleLines.join('\n')}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="2"/>
  </build>
</model>
`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;

  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;

  const encoder = new TextEncoder();
  return createZip([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(relationships) },
    { name: '3D/3dmodel.model', data: encoder.encode(model) },
  ]);
}

export function toOBJ(mesh: MeshData, scale: number, baseName: string): { obj: string; mtl: string } {
  const welded = weldByPosition(mesh);
  const positions = new Float32Array(welded.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = welded.positions[i] * scale;
  const weldedIndices = welded.indices;
  const materials = mesh.materials.length ? mesh.materials : ([[128, 128, 128]] as Rgb[]);
  const obj: string[] = ['# WorldLens OBJ export', `mtllib ${baseName}.mtl`];
  for (let i = 0; i < positions.length; i += 3) {
    obj.push(`v ${positions[i].toFixed(4)} ${positions[i + 1].toFixed(4)} ${positions[i + 2].toFixed(4)}`);
  }
  const triangles = mesh.indices.length / 3;
  const byMaterial = new Map<number, number[]>();
  for (let t = 0; t < triangles; t++) {
    const material = mesh.triangleMaterial[t] ?? 0;
    const list = byMaterial.get(material) ?? [];
    list.push(t);
    byMaterial.set(material, list);
  }
  for (const [material, list] of [...byMaterial.entries()].sort((a, b) => a[0] - b[0])) {
    obj.push(`g material_${material}`);
    obj.push(`usemtl worldlens_${material}`);
    for (const t of list) {
      obj.push(`f ${weldedIndices[t * 3] + 1} ${weldedIndices[t * 3 + 1] + 1} ${weldedIndices[t * 3 + 2] + 1}`);
    }
  }
  const mtl: string[] = ['# WorldLens materials'];
  materials.forEach((rgb, index) => {
    mtl.push(`newmtl worldlens_${index}`);
    mtl.push(`Ka 0.100 0.100 0.100`);
    mtl.push(`Kd ${(rgb[0] / 255).toFixed(4)} ${(rgb[1] / 255).toFixed(4)} ${(rgb[2] / 255).toFixed(4)}`);
    mtl.push('Ks 0.000 0.000 0.000');
    mtl.push('d 1.0');
    mtl.push('illum 2');
    mtl.push('');
  });
  return { obj: obj.join('\n') + '\n', mtl: mtl.join('\n') };
}

function pad4(length: number): number {
  return (4 - (length % 4)) % 4;
}

export function toGLB(mesh: MeshData, scale: number, title = 'WorldLens'): Uint8Array {
  const positions = scaledPositions(mesh, scale);
  const vertexCount = positions.length / 3;
  const indexCount = mesh.indices.length;
  const positionBytes = vertexCount * 12;
  const colorBytes = vertexCount * 4;
  const indexBytes = indexCount * 4;
  const positionsOffset = 0;
  const colorsOffset = positionsOffset + positionBytes + pad4(positionBytes);
  const indicesOffset = colorsOffset + colorBytes + pad4(colorsOffset + colorBytes);
  const totalBuffer = indicesOffset + indexBytes + pad4(indicesOffset + indexBytes);
  const bin = new Uint8Array(totalBuffer);
  const binView = new DataView(bin.buffer);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    binView.setFloat32(positionsOffset + i * 12, x, true);
    binView.setFloat32(positionsOffset + i * 12 + 4, y, true);
    binView.setFloat32(positionsOffset + i * 12 + 8, z, true);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
    bin[colorsOffset + i * 4] = mesh.colors[i * 3] ?? 128;
    bin[colorsOffset + i * 4 + 1] = mesh.colors[i * 3 + 1] ?? 128;
    bin[colorsOffset + i * 4 + 2] = mesh.colors[i * 3 + 2] ?? 128;
    bin[colorsOffset + i * 4 + 3] = 255;
  }
  for (let i = 0; i < indexCount; i++) {
    binView.setUint32(indicesOffset + i * 4, mesh.indices[i], true);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'WorldLens' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: title }],
    meshes: [
      {
        name: title,
        primitives: [
          {
            attributes: { POSITION: 0, COLOR_0: 1 },
            indices: 2,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'WorldLens',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0,
          roughnessFactor: 0.9,
        },
        doubleSided: false,
      },
    ],
    buffers: [{ byteLength: totalBuffer }],
    bufferViews: [
      { buffer: 0, byteOffset: positionsOffset, byteLength: positionBytes, target: 34962 },
      { buffer: 0, byteOffset: colorsOffset, byteLength: colorBytes, target: 34962 },
      { buffer: 0, byteOffset: indicesOffset, byteLength: indexBytes, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: vertexCount,
        type: 'VEC3',
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      { bufferView: 1, componentType: 5121, normalized: true, count: vertexCount, type: 'VEC4' },
      { bufferView: 2, componentType: 5125, count: indexCount, type: 'SCALAR' },
    ],
  };

  const encoder = new TextEncoder();
  const jsonBytes = encoder.encode(JSON.stringify(gltf));
  const jsonPadded = jsonBytes.length + pad4(jsonBytes.length);
  const binPadded = bin.length + pad4(bin.length);
  const total = 12 + 8 + jsonPadded + 8 + binPadded;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPadded, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(0x20, 20, 20 + jsonPadded);
  bytes.set(jsonBytes, 20);
  const binChunkStart = 20 + jsonPadded;
  view.setUint32(binChunkStart, binPadded, true);
  view.setUint32(binChunkStart + 4, 0x004e4942, true);
  bytes.set(bin, binChunkStart + 8);
  return bytes;
}

export function exportMesh(
  format: ExportFormatId,
  mesh: MeshData,
  scale: number,
  baseName: string,
  title = 'WorldLens',
): ExportOutput {
  switch (format) {
    case 'stl':
      return {
        primary: { extension: 'stl', bytes: toBinarySTL(mesh, scale) },
        extras: [],
        mime: 'model/stl',
      };
    case 'stl-ascii':
      return {
        primary: { extension: 'stl', bytes: new TextEncoder().encode(toAsciiSTL(mesh, scale)) },
        extras: [],
        mime: 'model/stl',
      };
    case '3mf':
      return {
        primary: { extension: '3mf', bytes: to3MF(mesh, scale, title) },
        extras: [],
        mime: 'model/3mf',
      };
    case 'obj': {
      const { obj, mtl } = toOBJ(mesh, scale, baseName);
      return {
        primary: { extension: 'obj', bytes: new TextEncoder().encode(obj) },
        extras: [{ extension: 'mtl', bytes: new TextEncoder().encode(mtl) }],
        mime: 'model/obj',
      };
    }
    case 'glb':
      return {
        primary: { extension: 'glb', bytes: toGLB(mesh, scale, title) },
        extras: [],
        mime: 'model/gltf-binary',
      };
    default:
      throw new Error(`Unsupported export format: ${format}`);
  }
}

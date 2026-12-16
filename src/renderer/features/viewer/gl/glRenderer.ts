/**
 * WebGL2 instanced-quad renderer for the full-detail chunks and the distant
 * LOD terrain. No Three.js: one draw call per LOD node per pass, quads read
 * straight from the packed u32 layout built in `lodNode.ts`.
 *
 * The LOD shaders are adapted from the MIT-licensed far-terrain renderer
 * noted in THIRD_PARTY_NOTICES.md: the vertex shader expands one instanced
 * quad from its packed words, and the fragment shader picks the mip level
 * from the derivatives of the untiled block coordinates (textureGrad), so
 * merged faces never show seams at tile borders. The fragment shader also
 * applies the per-chunk coverage dissolve, level fades, skirts and node-edge
 * walls. WorldLens maps its block states to layers of a texture 2D array
 * built from the game atlas.
 */

import { LAVA_FPS, WATER_FPS } from '../animation';
import { lodNodeOrigin, lodSize, lodVoxel, type LodNodeRef } from './lodNode';

const COV_RANGE = 60; // coverage texture wraps every 128 chunks

export const LOD_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in uvec3 aQuad;
uniform mat4 uVP;
uniform vec3 uOrigin;       // node origin relative to the camera (x, y base, z)
uniform float uScale;       // voxel edge in blocks
uniform float uFluid;       // fluid surface relative to the node base
uniform float uClamp;       // highest vertex relative to the node base
uniform vec2 uTarget;       // fog centre relative to the camera (xz)
uniform vec2 uFog;
uniform float uDay;
uniform int uEdges;
uniform vec2 uSink;
uniform sampler2D uTints;   // 256 x 1 biome tint colours
uniform int uLayers[192];   // state * 3 + [top, side, bottom]
uniform int uOverlay[192];
uniform int uStateTint[64]; // 0 none, 1 grass, 2 foliage, 3 water
out vec2 vUV;
out vec2 vLocal;
out vec2 vCell;
out vec2 vNrm;
out vec3 vLight;
out float vFog;
flat out int vSkirt;
flat out int vTop;
flat out int vFace;
flat out vec2 vLayer;
flat out vec3 vTint;
flat out vec4 vAO;
const float SHADE[6] = float[6](0.6, 0.6, 1.0, 0.5, 0.8, 0.8);
float curve(float l) {
  float f = l / 15.0, b = f / (4.0 - 3.0 * f), g = 1.0 - b;
  return mix(b, 1.0 - g * g * g * g, 0.5);
}
void main() {
  uint a = aQuad.x, b = aQuad.y, sh = aQuad.z;
  int face = int((a >> 18u) & 7u);
  float w = float(((a >> 21u) & 31u) + 1u), h = float((b & 255u) + 1u);
  float cu = float(gl_VertexID & 1), cv = float(gl_VertexID >> 1);
  if (face == 0 || face == 2 || face == 5) { float t = cu; cu = cv; cv = t; }
  vCell = vec2(cu * w, cv * h);
  vAO = vec4(float(sh & 3u), float((sh >> 2u) & 3u), float((sh >> 4u) & 3u), float((sh >> 6u) & 3u));
  vec3 p = vec3(float(a & 31u), float((a >> 10u) & 255u), float((a >> 5u) & 31u)), off;
  if (face < 2) off = vec3(face == 0 ? 1.0 : 0.0, cv * h, cu * w);
  else if (face < 4) off = vec3(cu * w, face == 2 ? 1.0 : 0.0, cv * h);
  else off = vec3(cu * w, cv * h, face == 4 ? 1.0 : 0.0);
  vec3 lp = (p + off) * uScale;
  // A fraction of a pixel bigger on every side: merged rectangles meet at
  // T-junctions, where rounding leaves one-pixel cracks of sky.
  vec3 du = face < 2 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 dv = face < 2 || face > 3 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
  float grow = ((a >> 26u) & 1u) == 1u ? 0.0 : 0.003 + 0.0007 * length(uOrigin + lp);
  lp += (du * (cu * 2.0 - 1.0) + dv * (cv * 2.0 - 1.0)) * grow;
  lp.y = min(lp.y, uClamp);
  // A coarse node standing in for finer ones inside the chunk radius sits
  // half a voxel lower so it never rises above the near terrain.
  if (uSink.x > 0.0 && length(uOrigin.xz + lp.xz - uTarget) < uSink.y) lp.y -= uSink.x;
  if (((a >> 26u) & 1u) == 1u) lp.y = uFluid;
  uint state = (b >> 8u) & 0xFFFFu;
  int biome = int(b >> 24u);
  int faceGroup = face == 2 ? 0 : (face == 3 ? 2 : 1);
  int slot = int(state) * 3 + faceGroup;
  int layer = uLayers[slot];
  int overlay = uOverlay[slot];
  vLayer = vec2(float(layer), float(overlay));
  int tintMode = uStateTint[int(min(state, 63u))];
  vec3 tint = vec3(1.0);
  if (tintMode == 1 || tintMode == 2) tint = texelFetch(uTints, ivec2(clamp(biome, 0, 255), 0), 0).rgb;
  else if (tintMode == 3) tint = vec3(0.42, 0.62, 1.0);
  vTint = tint;
  vUV = face < 2 ? vec2(face == 0 ? -lp.z : lp.z, -lp.y)
    : face < 4 ? vec2(lp.x, face == 2 ? lp.z : -lp.z)
    : vec2(face == 4 ? lp.x : -lp.x, -lp.y);
  // Light: sky light of the voxel in front of the face, dimmer with depth
  // under water, through the game light curve; lava and other emissive faces glow.
  vec3 day = mix(vec3(0.16, 0.2, 0.34), vec3(1.0), uDay);
  float sky = float((sh >> 8u) & 15u);
  if (((a >> 28u) & 1u) == 1u) sky = min(sky, clamp(15.0 - (uFluid - lp.y), 0.0, 15.0));
  vLight = ((a >> 29u) & 1u) == 1u ? vec3(1.0) : SHADE[face] * curve(sky) * day;
  // The coverage test looks at the voxel's own column: side faces nudge in.
  vec2 nrm2 = face == 0 ? vec2(1.0, 0.0) : face == 1 ? vec2(-1.0, 0.0) : face == 4 ? vec2(0.0, 1.0) : face == 5 ? vec2(0.0, -1.0) : vec2(0.0);
  vNrm = nrm2;
  vLocal = lp.xz - nrm2 * 0.5;
  vSkirt = int((a >> 27u) & 1u);
  vTop = int((a >> 26u) & 1u);
  vFace = face;
  vec3 pos = uOrigin + lp;
  // Faces only some neighbours need: a node-edge wall where the node beside
  // is of the same level, a skirt on a node that no exact chunk borders.
  int side = face == 0 ? 1 : face == 1 ? 2 : face == 4 ? 4 : face == 5 ? 8 : 0;
  if ((((a >> 30u) & 1u) == 1u && (uEdges & side) == 0) || (vSkirt == 1 && (uEdges & 16) == 0)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vFog = smoothstep(uFog.x, uFog.y, length(pos.xz - uTarget));
  gl_Position = uVP * vec4(pos, 1.0);
}`;

export const LOD_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2D uCov;     // R32F 128 x 128 chunk coverage time (s + 1)
uniform sampler2DArray uTex;
uniform ivec2 uNodeChunk;
uniform ivec2 uCamChunk;
uniform int uCover;
uniform int uPass;
uniform vec3 uFogColor;
uniform vec2 uFade;
uniform float uTime;
in vec2 vUV;
in vec2 vLocal;
in vec2 vCell;
in vec2 vNrm;
in vec3 vLight;
in float vFog;
flat in int vSkirt;
flat in int vTop;
flat in int vFace;
flat in vec2 vLayer;
flat in vec3 vTint;
flat in vec4 vAO;
out vec4 o;
// The time (s + 1) an exact chunk was first drawn at this local position, or 0.
float coverAt(vec2 p) {
  ivec2 ch = uNodeChunk + ivec2(floor(p / 16.0)), dd = abs(ch - uCamChunk);
  return max(dd.x, dd.y) < ${COV_RANGE} ? texelFetch(uCov, ch & 127, 0).r : 0.0;
}
bool covered(vec2 p) { return coverAt(p) > 0.5; }
void main() {
  // A node replacing another level fades in over it, screen-door style: the
  // two draw complementary pixels of the same noise.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (uFade.y > 0.5 ? n >= uFade.x : n < uFade.x) discard;
  vec2 dx = dFdx(vUV), dy = dFdy(vUV), f = fract(vUV);
  vec4 t = textureGrad(uTex, vec3(f, vLayer.x), dx, dy);
  vec3 c = t.rgb * vTint;
  if (vLayer.y >= 0.0) {
    vec4 ov = textureGrad(uTex, vec3(f, vLayer.y), dx, dy);
    c = mix(c, ov.rgb * vTint, ov.a);
  }
  if (uCover == 1) {
    float cv = coverAt(vLocal); // under an exact chunk: dissolves over 0.35 s
    if (vTop == 1) {
      // A sea surface stays a pixel into the exact chunks too, so the edge
      // of the loaded chunks' sea has no dashed seam.
      vec2 m = fwidth(vLocal) + 0.02;
      cv = min(min(coverAt(vLocal + m), coverAt(vLocal - m)), min(coverAt(vLocal + vec2(m.x, -m.y)), coverAt(vLocal - vec2(m.x, m.y))));
    }
    if (cv > 0.5 && n < clamp((uTime - cv + 1.0) / 0.35, 0.0, 1.0)) discard;
    if (vSkirt == 1 && !covered(vLocal + vNrm)) discard; // skirt closes the seam only
  } else if (vSkirt == 1) discard;
  // Cutout texels (leaves): the texture's average colour, darker, where the
  // leaves have holes; nothing is meshed behind a leaf voxel's faces.
  if (uPass == 0 && t.a < 0.5) c = textureLod(uTex, vec3(0.5, 0.5, vLayer.x), 4.0).rgb * vTint * 0.8;
  // Smooth AO: per-voxel corner values bilinear within each voxel.
  vec2 g = fract(vCell);
  float ao = mix(mix(vAO.x, vAO.y, g.x), mix(vAO.z, vAO.w, g.x), g.y);
  c = mix(c * vLight * (0.5 + ao / 6.0), uFogColor, vFog);
  if (uPass == 1) o = vec4(c, 0.72);
  else o = vec4(c, 1.0);
}`;

const SKY_VS = `#version 300 es
out vec2 vNdc;
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) * 4 - 1), float((gl_VertexID >> 1) * 4 - 1));
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

const SKY_FS = `#version 300 es
precision highp float;
uniform vec3 uR, uU, uD, uHorizon, uZenith;
uniform vec2 uTan;
in vec2 vNdc;
out vec4 o;
void main() {
  vec3 dir = normalize(uD + uR * vNdc.x * uTan.x + uU * vNdc.y * uTan.y);
  o = vec4(mix(uHorizon, uZenith, sqrt(smoothstep(-0.02, 0.55, dir.y))), 1.0);
}`;

const CHUNK_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
layout(location=3) in vec2 aUv;
uniform mat4 uVP;
uniform vec3 uChunk;      // chunk origin in world blocks
uniform vec3 uCam;
uniform vec2 uFog;
uniform sampler2D uAnim;  // one animation class per atlas tile
uniform vec2 uAtlasGrid;  // atlas columns, rows
uniform float uTime;      // seconds, for the leaf sway
out vec3 vColor;
out vec2 vUv;
out float vFog;
out float vLight;
void main() {
  vec3 n = normalize(aNormal);
  vec3 pos = aPos;
  ivec2 cell = ivec2(floor(aUv * uAtlasGrid));
  int rowFromTop = int(uAtlasGrid.y) - 1 - cell.y;
  int tile = clamp(rowFromTop * int(uAtlasGrid.x) + cell.x, 0, 255);
  float anim = floor(texelFetch(uAnim, ivec2(tile, 0), 0).r * 255.0 + 0.5);
  if (anim > 2.5) {
    float phase = uTime * 1.7 + (uChunk.x + pos.x) * 0.31 + (uChunk.z + pos.z) * 0.23;
    float amount = 0.055 * (0.4 + 0.6 * clamp(n.y, 0.0, 1.0));
    pos.x += sin(phase) * amount;
    pos.z += cos(phase * 0.87) * amount * 0.8;
  }
  vec3 rel = uChunk + pos - uCam;
  float sky = 0.5 + 0.5 * n.y;
  float sun = max(dot(n, normalize(vec3(0.45, 0.83, 0.30))), 0.0);
  vLight = 0.74 + 0.18 * sky + 0.20 * sun;
  vColor = aColor;
  vUv = aUv;
  vFog = smoothstep(uFog.x, uFog.y, length(rel.xz));
  gl_Position = uVP * vec4(rel, 1.0);
}`;

const CHUNK_FS = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
uniform vec3 uFogColor;
uniform float uFogOn;
uniform sampler2D uAnim;
uniform vec2 uAtlasGrid;
uniform float uTime;
uniform vec2 uAnimFps;
uniform int uPass;
in vec3 vColor;
in vec2 vUv;
in float vFog;
in float vLight;
out vec4 o;
void main() {
  ivec2 cell = ivec2(floor(vUv * uAtlasGrid));
  int rowFromTop = int(uAtlasGrid.y) - 1 - cell.y;
  int tile = clamp(rowFromTop * int(uAtlasGrid.x) + cell.x, 0, 255);
  vec4 info = texelFetch(uAnim, ivec2(tile, 0), 0);
  float anim = floor(info.r * 255.0 + 0.5);
  vec2 uv = vUv;
  int count = int(floor(info.b * 255.0 + 0.5));
  if (count > 0) {
    int first = int(floor(info.g * 255.0 + 0.5));
    float ticks = floor(info.a * 255.0 + 0.5);
    float fps = ticks > 0.5 ? 20.0 / ticks : (anim < 1.5 ? uAnimFps.x : (anim < 2.5 ? uAnimFps.y : 20.0));
    int frame = int(mod(floor(uTime * fps), float(count)));
    int frameTile = first + frame;
    ivec2 frameCell = ivec2(frameTile % int(uAtlasGrid.x), frameTile / int(uAtlasGrid.x));
    vec2 frameGrid = vec2(float(frameCell.x), uAtlasGrid.y - 1.0 - float(frameCell.y));
    uv = (frameGrid + fract(vUv * uAtlasGrid)) / uAtlasGrid;
  }
  vec4 t = texture(uAtlas, uv);
  if (uPass == 0 && t.a < 0.5) discard;
  vec3 c = pow(t.rgb, vec3(2.2)) * vColor * vLight;
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  c = mix(c, uFogColor, vFog * uFogOn);
  if (uPass == 1) o = vec4(c * vec3(0.25, 0.46, 0.89), 0.72);
  else o = vec4(c, 1.0);
}`;

export interface GlTextureSet {
  /** One 16 x 16 tile per layer, null for a missing tile. */
  images: (HTMLCanvasElement | null)[];
  /** Layer index for each state face: state * 3 + [top, side, bottom]. */
  stateLayers: Int32Array;
  /** Overlay layer index per state face, or -1. */
  overlayLayers: Int32Array;
  /** Tint mode per state: 0 none, 1 grass, 2 foliage, 3 water. */
  stateTint?: Uint8Array | Int32Array;
  /** 256 RGBA grass tint colours, one per biome id. */
  tint: Uint8Array;
  /** One RGBA texel per atlas tile: red is the animation class. */
  animation: Uint8Array;
}

export interface GlCamera {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
  aspect: number;
}

export interface GlNodeMark {
  /** Side walls at +X -X +Z -Z (bits 0-3) and skirts (bit 4). */
  edges: number;
  /** Sink amount in blocks and the radius around the target where it applies. */
  sinkX: number;
  sinkY: number;
}

export interface GlDrawOptions {
  camera: GlCamera;
  /** Fog centre (camera position on the ground). */
  target: { x: number; z: number };
  near: number;
  fogNear: number;
  fogFar: number;
  fogColor: [number, number, number];
  zenith: [number, number, number];
  horizon: [number, number, number];
  /** Fluid surface world Y: 63 Overworld, 32 Nether lava sea, 0 End. */
  seaLevel: number;
  /** Highest allowed LOD vertex world Y (Nether cut + 1), or undefined. */
  vertexClampY?: number;
  /** Node keys in draw order. */
  nodes: string[];
  /** Per-node edge mask and sink, keyed like `nodes`. */
  nodeMarks?: Record<string, GlNodeMark>;
  /** Chunk coverage timestamps: 128 x 128 float, or null. */
  coverage?: Float32Array | null;
  coverageVersion?: number;
  /** Full-detail chunk keys in draw order. */
  chunks?: string[];
  /** Seconds since the viewer opened, for animated chunk textures. */
  time?: number;
}

/** A full-detail chunk mesh as produced by terrain.ts. */
export interface GlChunkGeometry {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
}

interface GlChunk {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
  wvao: WebGLVertexArrayObject | null;
  wbuffer: WebGLBuffer | null;
  water: number;
  x: number;
  z: number;
}

interface GlNode {
  ref: LodNodeRef;
  x0: number;
  z0: number;
  yBase: number;
  y0: number;
  y1: number;
  vao: WebGLVertexArrayObject | null;
  wvao: WebGLVertexArrayObject | null;
  buffer: WebGLBuffer | null;
  count: number;
  water: number;
  fadeIn: number;
}

export interface GlNodeInfo {
  yBase: number;
  minY: number;
  maxY: number;
}

type Mat4 = Float32Array;

function perspective(out: Mat4, fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function lookAt(out: Mat4, eye: number[], center: number[], up: number[]): Mat4 {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xy /= len;
  xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

interface Program {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create a WebGL shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'shader compile failed';
    gl.deleteShader(shader);
    throw new Error(`WebGL shader error: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string, uniforms: string[]): Program {
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create a WebGL program.');
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'program link failed';
    gl.deleteProgram(program);
    throw new Error(`WebGL program error: ${log}`);
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniforms) u[name] = gl.getUniformLocation(program, name);
  return { program, u };
}

/** Forward vector for a camera yaw and pitch (same convention as ViewerControls). */
export function cameraForward(yaw: number, pitch: number): [number, number, number] {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

const FADE_MS = 320;
const LAYER_SLOTS = 192;

export class GlRenderer {
  readonly gl: WebGL2RenderingContext;
  private lod: Program;
  private chunk: Program;
  private sky: Program;
  private skyVao: WebGLVertexArrayObject;
  private nodes = new Map<string, GlNode>();
  private chunks = new Map<string, GlChunk>();
  private shown = new Set<string>();
  private leaving: { key: string; t: number }[] = [];
  private texture: WebGLTexture | null = null;
  private tintTexture: WebGLTexture | null = null;
  private coverageTexture: WebGLTexture | null = null;
  private atlas: WebGLTexture | null = null;
  private animationTexture: WebGLTexture | null = null;
  private atlasColumns = 32;
  private atlasRows = 1;
  private stateLayers = new Int32Array(LAYER_SLOTS);
  private overlayLayers = new Int32Array(LAYER_SLOTS).fill(-1);
  private stateTint = new Int32Array(64);
  private vp: Mat4 = new Float32Array(16);
  private proj: Mat4 = new Float32Array(16);
  private view: Mat4 = new Float32Array(16);
  private hasTextures = false;
  private coverageVersion = -1;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WorldLens needs WebGL 2 for this renderer.');
    this.gl = gl;
    this.lod = link(gl, LOD_VS, LOD_FS, [
      'uVP', 'uOrigin', 'uScale', 'uFluid', 'uClamp', 'uTarget', 'uFog', 'uDay', 'uEdges', 'uSink',
      'uTints', 'uLayers', 'uOverlay', 'uStateTint',
      'uCov', 'uTex', 'uNodeChunk', 'uCamChunk', 'uCover', 'uPass', 'uFogColor', 'uFade', 'uTime',
    ]);
    this.chunk = link(gl, CHUNK_VS, CHUNK_FS, [
      'uVP', 'uChunk', 'uCam', 'uFog', 'uAtlas', 'uAnim', 'uAtlasGrid', 'uTime', 'uAnimFps', 'uFogColor', 'uFogOn', 'uPass',
    ]);
    this.sky = link(gl, SKY_VS, SKY_FS, ['uR', 'uU', 'uD', 'uHorizon', 'uZenith', 'uTan']);
    this.skyVao = gl.createVertexArray() as WebGLVertexArrayObject;
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  /** Upload the block texture array, biome tint table and state tables. */
  setTextures(set: GlTextureSet): void {
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    const layers = Math.max(1, set.images.length);
    const texture = gl.createTexture();
    if (!texture) throw new Error('Could not create the texture array.');
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    const levels = 5;
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, 16, 16, layers);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const blank = document.createElement('canvas');
    blank.width = 16;
    blank.height = 16;
    const blankCtx = blank.getContext('2d');
    if (blankCtx) {
      blankCtx.fillStyle = '#7d7d7d';
      blankCtx.fillRect(0, 0, 16, 16);
    }
    for (let layer = 0; layer < layers; layer++) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 16, 16, 1, gl.RGBA, gl.UNSIGNED_BYTE, set.images[layer] ?? blank);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, max));
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    this.texture = texture;

    if (this.tintTexture) gl.deleteTexture(this.tintTexture);
    const tintTexture = gl.createTexture();
    if (!tintTexture) throw new Error('Could not create the tint texture.');
    gl.bindTexture(gl.TEXTURE_2D, tintTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, set.tint);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.tintTexture = tintTexture;

    if (this.animationTexture) gl.deleteTexture(this.animationTexture);
    const animationTexture = gl.createTexture();
    if (!animationTexture) throw new Error('Could not create the animation texture.');
    gl.bindTexture(gl.TEXTURE_2D, animationTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, set.animation ?? new Uint8Array(256 * 4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.animationTexture = animationTexture;

    if (!this.coverageTexture) {
      const coverage = gl.createTexture();
      if (coverage) {
        gl.bindTexture(gl.TEXTURE_2D, coverage);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 128, 128, 0, gl.RED, gl.FLOAT, new Float32Array(128 * 128));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.coverageTexture = coverage;
      }
    }

    this.stateLayers.fill(0);
    this.stateLayers.set(set.stateLayers.subarray(0, Math.min(LAYER_SLOTS, set.stateLayers.length)));
    this.overlayLayers.fill(-1);
    this.overlayLayers.set(set.overlayLayers.subarray(0, Math.min(LAYER_SLOTS, set.overlayLayers.length)));
    this.stateTint.fill(0);
    if (set.stateTint) for (let i = 0; i < Math.min(64, set.stateTint.length); i++) this.stateTint[i] = set.stateTint[i];
    this.hasTextures = true;
  }

  /** Upload the block atlas that the full-detail chunk meshes sample. */
  setAtlas(canvas: HTMLCanvasElement, columns = 32, rows = 1): void {
    const gl = this.gl;
    this.atlasColumns = Math.max(1, columns);
    this.atlasRows = Math.max(1, rows);
    if (this.atlas) gl.deleteTexture(this.atlas);
    const texture = gl.createTexture();
    if (!texture) throw new Error('Could not create the atlas texture.');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.atlas = texture;
  }

  /** Upload a full-detail chunk mesh: solid part and translucent water part. */
  uploadChunk(key: string, solid: GlChunkGeometry | null, water: GlChunkGeometry | null, x: number, z: number): void {
    this.removeChunk(key);
    const gl = this.gl;
    const part = (geometry: GlChunkGeometry | null): { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number } | null => {
      if (!geometry || geometry.positions.length === 0) return null;
      const data = packChunk(geometry);
      const buffer = gl.createBuffer() as WebGLBuffer;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const vao = gl.createVertexArray() as WebGLVertexArrayObject;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const stride = 11 * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 36);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      return { vao, buffer, count: geometry.positions.length / 3 };
    };
    const opaque = part(solid);
    const liquid = part(water);
    if (!opaque && !liquid) return;
    this.chunks.set(key, {
      vao: opaque?.vao ?? (null as unknown as WebGLVertexArrayObject),
      buffer: opaque?.buffer ?? (null as unknown as WebGLBuffer),
      count: opaque?.count ?? 0,
      wvao: liquid?.vao ?? null,
      wbuffer: liquid?.buffer ?? null,
      water: liquid?.count ?? 0,
      x,
      z,
    });
  }

  removeChunk(key: string): void {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    const gl = this.gl;
    if (chunk.buffer) {
      gl.deleteVertexArray(chunk.vao);
      gl.deleteBuffer(chunk.buffer);
    }
    if (chunk.wvao && chunk.wbuffer) {
      gl.deleteVertexArray(chunk.wvao);
      gl.deleteBuffer(chunk.wbuffer);
    }
    this.chunks.delete(key);
  }

  /** Upload one node's quads: opaque first, translucent at the end of the buffer. */
  upload(key: string, quads: Uint32Array, count: number, water: number, info: GlNodeInfo): void {
    const gl = this.gl;
    this.remove(key);
    const [level, nx, nz] = key.split(':').map(Number);
    const ref: LodNodeRef = { level, nx, nz };
    const origin = lodNodeOrigin(ref);
    const opaque = count - water;
    if (!quads.byteLength || count <= 0) {
      this.nodes.set(key, {
        ref,
        x0: origin.x,
        z0: origin.z,
        yBase: info.yBase,
        y0: info.minY,
        y1: info.maxY,
        vao: null,
        wvao: null,
        buffer: null,
        count: 0,
        water: 0,
        fadeIn: performance.now(),
      });
      return;
    }
    const buffer = gl.createBuffer() as WebGLBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, quads, gl.STATIC_DRAW);
    const makeVao = (offset: number): WebGLVertexArrayObject => {
      const vao = gl.createVertexArray() as WebGLVertexArrayObject;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribIPointer(0, 3, gl.UNSIGNED_INT, 12, offset);
      gl.vertexAttribDivisor(0, 1);
      return vao;
    };
    const vao = opaque > 0 ? makeVao(0) : null;
    const wvao = water > 0 ? makeVao(opaque * 12) : null;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.nodes.set(key, {
      ref,
      x0: origin.x,
      z0: origin.z,
      yBase: info.yBase,
      y0: info.minY,
      y1: info.maxY,
      vao,
      wvao,
      buffer,
      count: opaque,
      water,
      fadeIn: performance.now(),
    });
  }

  remove(key: string): void {
    const node = this.nodes.get(key);
    if (!node) return;
    const gl = this.gl;
    if (node.buffer) {
      if (node.vao) gl.deleteVertexArray(node.vao);
      if (node.wvao) gl.deleteVertexArray(node.wvao);
      gl.deleteBuffer(node.buffer);
    }
    this.nodes.delete(key);
  }

  clear(): void {
    for (const key of [...this.nodes.keys()]) this.remove(key);
    this.shown.clear();
    this.leaving = [];
  }

  clearChunks(): void {
    for (const key of [...this.chunks.keys()]) this.removeChunk(key);
  }

  resize(width: number, height: number, pixelRatio: number): void {
    const ratio = Math.max(0.5, Math.min(2, pixelRatio));
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    if (this.gl.canvas.width !== w || this.gl.canvas.height !== h) {
      this.gl.canvas.width = w;
      this.gl.canvas.height = h;
    }
  }

  private updateCoverage(data: Float32Array): void {
    const gl = this.gl;
    if (!this.coverageTexture) return;
    gl.bindTexture(gl.TEXTURE_2D, this.coverageTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 128, 128, 0, gl.RED, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  draw(options: GlDrawOptions): void {
    const gl = this.gl;
    const { camera } = options;
    const width = gl.canvas.width || 1;
    const height = gl.canvas.height || 1;
    gl.viewport(0, 0, width, height);

    const forward = cameraForward(camera.yaw, camera.pitch);
    const eye = [0, 0, 0];
    lookAt(this.view, eye, forward, [0, 1, 0]);
    const far = Math.max(options.fogFar * 1.25 + 256, 4096);
    perspective(this.proj, (camera.fov * Math.PI) / 180, camera.aspect, Math.max(0.25, options.near), far);
    multiply(this.vp, this.proj, this.view);

    const right = normalize3(cross3(forward, [0, 1, 0]));
    const up = normalize3(cross3(right, forward));
    const tanHalf = Math.tan(((camera.fov * Math.PI) / 180) / 2);

    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(options.horizon[0], options.horizon[1], options.horizon[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Sky gradient behind everything.
    gl.useProgram(this.sky.program);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.skyVao);
    gl.uniform3f(this.sky.u.uR, right[0], right[1], right[2]);
    gl.uniform3f(this.sky.u.uU, up[0], up[1], up[2]);
    gl.uniform3f(this.sky.u.uD, forward[0], forward[1], forward[2]);
    gl.uniform3f(this.sky.u.uHorizon, options.horizon[0], options.horizon[1], options.horizon[2]);
    gl.uniform3f(this.sky.u.uZenith, options.zenith[0], options.zenith[1], options.zenith[2]);
    gl.uniform2f(this.sky.u.uTan, tanHalf * camera.aspect, tanHalf);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);

    const chunkKeys = options.chunks ?? [];
    if (!this.hasTextures || (this.nodes.size === 0 && chunkKeys.length === 0)) return;

    const nowMs = performance.now();
    const nowSec = nowMs / 1000;
    if (options.coverage && options.coverageVersion !== this.coverageVersion) {
      this.coverageVersion = options.coverageVersion ?? -1;
      this.updateCoverage(options.coverage);
    }

    // Fades: a node that wasn't drawn last frame fades in; one that is no
    // longer drawn fades out over the nodes that replace it.
    const wanted = new Set(options.nodes);
    for (const key of options.nodes) {
      const node = this.nodes.get(key);
      if (node && !this.shown.has(key)) node.fadeIn = nowMs;
    }
    for (const key of this.shown) {
      if (!wanted.has(key) && this.nodes.has(key)) this.leaving.push({ key, t: nowMs });
    }
    this.leaving = this.leaving.filter((l) => nowMs - l.t < FADE_MS && !wanted.has(l.key) && this.nodes.has(l.key));
    this.shown = new Set([...wanted].filter((key) => this.nodes.has(key)));
    const fadeOf = new Map<string, [number, number]>();
    for (const l of this.leaving) fadeOf.set(l.key, [Math.min(1, (nowMs - l.t) / FADE_MS), 0]);

    const P = this.lod;
    gl.useProgram(P.program);
    gl.uniformMatrix4fv(P.u.uVP, false, this.vp);
    gl.uniform2f(P.u.uTarget, options.target.x - camera.x, options.target.z - camera.z);
    gl.uniform2f(P.u.uFog, options.fogNear, options.fogFar);
    gl.uniform1f(P.u.uDay, 1);
    gl.uniform3f(P.u.uFogColor, options.fogColor[0], options.fogColor[1], options.fogColor[2]);
    gl.uniform1i(P.u.uCover, options.coverage ? 1 : 0);
    gl.uniform1i(P.u.uPass, 0);
    gl.uniform1f(P.u.uTime, nowSec);
    gl.uniform2f(P.u.uFade, 1, 1);
    gl.uniform1i(P.u.uTints, 1);
    gl.uniform1iv(P.u.uLayers, this.stateLayers);
    gl.uniform1iv(P.u.uOverlay, this.overlayLayers);
    gl.uniform1iv(P.u.uStateTint, this.stateTint);
    gl.uniform1i(P.u.uTex, 0);
    gl.uniform1i(P.u.uCov, 4);
    gl.uniform2i(P.u.uCamChunk, Math.floor(camera.x / 16), Math.floor(camera.z / 16));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tintTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.coverageTexture);

    // Draw opaque quads (near first), then translucent water (far first).
    const baseList: GlNode[] = [];
    for (const key of options.nodes) {
      const node = this.nodes.get(key);
      if (node) baseList.push(node);
    }
    for (const l of this.leaving) {
      const node = this.nodes.get(l.key);
      if (node && !wanted.has(l.key)) baseList.push(node);
    }
    const distOf = (n: GlNode) => Math.hypot(n.x0 + lodSize(n.ref.level) / 2 - camera.x, n.z0 + lodSize(n.ref.level) / 2 - camera.z);

    for (let pass = 0; pass < 2; pass++) {
      const list = baseList
        .filter((n) => (pass === 0 ? n.count > 0 && n.vao : n.water > 0 && n.wvao))
        .sort((a, b) => (pass === 0 ? distOf(a) - distOf(b) : distOf(b) - distOf(a)));
      if (list.length === 0) continue;
      if (pass === 1) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniform1i(P.u.uPass, 1);
      }
      for (const node of list) {
        const level = node.ref.level;
        const mark = options.nodeMarks?.[`${level}:${node.ref.nx}:${node.ref.nz}`];
        const leavingFade = fadeOf.get(`${level}:${node.ref.nx}:${node.ref.nz}`);
        const fin = leavingFade ? leavingFade : [Math.min(1, (nowMs - node.fadeIn) / FADE_MS), 1] as [number, number];
        gl.uniform3f(P.u.uOrigin, node.x0 - camera.x, node.yBase - camera.y, node.z0 - camera.z);
        gl.uniform1f(P.u.uScale, lodVoxel(level));
        gl.uniform1f(P.u.uFluid, options.seaLevel - node.yBase);
        gl.uniform1f(P.u.uClamp, (options.vertexClampY ?? 1e9) - node.yBase);
        gl.uniform2i(P.u.uNodeChunk, node.x0 / 16, node.z0 / 16);
        gl.uniform1i(P.u.uEdges, mark?.edges ?? 31);
        gl.uniform2f(P.u.uSink, mark?.sinkX ?? 0, mark?.sinkY ?? 0);
        gl.uniform2f(P.u.uFade, fin[0], fin[1]);
        gl.bindVertexArray(pass === 0 ? node.vao : node.wvao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pass === 0 ? node.count : node.water);
      }
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Full-detail chunks draw over the LOD backdrop with normal depth.
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    this.drawChunks(options, chunkKeys);
  }

  private drawChunks(options: GlDrawOptions, keys: string[]): void {
    if (!this.atlas || keys.length === 0) return;
    const gl = this.gl;
    const C = this.chunk;
    const camera = options.camera;
    gl.useProgram(C.program);
    gl.uniformMatrix4fv(C.u.uVP, false, this.vp);
    gl.uniform3f(C.u.uCam, camera.x, camera.y, camera.z);
    gl.uniform2f(C.u.uFog, options.fogNear, options.fogFar);
    gl.uniform3f(C.u.uFogColor, options.fogColor[0], options.fogColor[1], options.fogColor[2]);
    gl.uniform1f(C.u.uFogOn, 1);
    gl.uniform1f(C.u.uTime, options.time ?? 0);
    gl.uniform2f(C.u.uAnimFps, WATER_FPS, LAVA_FPS);
    gl.uniform2f(C.u.uAtlasGrid, this.atlasColumns, this.atlasRows);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(C.u.uAtlas, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.animationTexture);
    gl.uniform1i(C.u.uAnim, 3);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1i(C.u.uPass, 0);
    for (const key of keys) {
      const chunk = this.chunks.get(key);
      if (!chunk || chunk.count === 0) continue;
      gl.bindVertexArray(chunk.vao);
      gl.uniform3f(C.u.uChunk, chunk.x, 0, chunk.z);
      gl.drawArrays(gl.TRIANGLES, 0, chunk.count);
    }
    // Water is translucent: far chunks first, no depth writes.
    const water = keys
      .map((key) => this.chunks.get(key))
      .filter((chunk): chunk is GlChunk => Boolean(chunk && chunk.water > 0));
    water.sort((a, b) => Math.hypot(b.x + 8 - camera.x, b.z + 8 - camera.z) - Math.hypot(a.x + 8 - camera.x, a.z + 8 - camera.z));
    if (water.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniform1i(C.u.uPass, 1);
      for (const chunk of water) {
        gl.bindVertexArray(chunk.wvao);
        gl.uniform3f(C.u.uChunk, chunk.x, 0, chunk.z);
        gl.drawArrays(gl.TRIANGLES, 0, chunk.water);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  dispose(): void {
    const gl = this.gl;
    this.clear();
    this.clearChunks();
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.tintTexture) gl.deleteTexture(this.tintTexture);
    if (this.coverageTexture) gl.deleteTexture(this.coverageTexture);
    if (this.atlas) gl.deleteTexture(this.atlas);
    if (this.animationTexture) gl.deleteTexture(this.animationTexture);
    gl.deleteVertexArray(this.skyVao);
    gl.deleteProgram(this.lod.program);
    gl.deleteProgram(this.chunk.program);
    gl.deleteProgram(this.sky.program);
  }
}

/** Interleave one chunk part: position(3) normal(3) colour(3) uv(2). */
export function packChunk(geometry: GlChunkGeometry): Float32Array {
  const vertices = geometry.positions.length / 3;
  const out = new Float32Array(vertices * 11);
  for (let i = 0; i < vertices; i++) {
    const o = i * 11;
    out[o] = geometry.positions[i * 3];
    out[o + 1] = geometry.positions[i * 3 + 1];
    out[o + 2] = geometry.positions[i * 3 + 2];
    out[o + 3] = geometry.normals[i * 3] ?? 0;
    out[o + 4] = geometry.normals[i * 3 + 1] ?? 1;
    out[o + 5] = geometry.normals[i * 3 + 2] ?? 0;
    out[o + 6] = geometry.colors[i * 3] ?? 1;
    out[o + 7] = geometry.colors[i * 3 + 1] ?? 1;
    out[o + 8] = geometry.colors[i * 3 + 2] ?? 1;
    out[o + 9] = geometry.uvs[i * 2] ?? 0;
    out[o + 10] = geometry.uvs[i * 2 + 1] ?? 0;
  }
  return out;
}

function cross3(a: number[], b: number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

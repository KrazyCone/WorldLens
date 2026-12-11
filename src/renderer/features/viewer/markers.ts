import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { LivePlayer, StructureMarker, Waypoint } from '../../../shared/types';

const textureCache = new Map<string, CanvasTexture>();

function labelTexture(title: string, color: string, subtitle?: string): CanvasTexture {
  const key = `${title}|${color}|${subtitle ?? ''}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const width = 640;
  const height = subtitle ? 200 : 144;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const radius = 26;
    ctx.beginPath();
    ctx.roundRect(6, 6, width - 12, height - 12, radius);
    ctx.fillStyle = 'rgba(9, 13, 18, 0.86)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.fillStyle = '#f2f7fb';
    ctx.font = 'bold 46px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const maxWidth = width - 56;
    let text = title;
    while (ctx.measureText(text).width > maxWidth && text.length > 3) {
      text = `${text.slice(0, -2)}…`;
    }
    ctx.fillText(text, 28, subtitle ? 66 : height / 2);

    if (subtitle) {
      ctx.fillStyle = 'rgba(190, 205, 218, 0.92)';
      ctx.font = '30px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(subtitle, 28, 130);
    }
  }

  const texture = new CanvasTexture(canvas);
  texture.anisotropy = 4;
  textureCache.set(key, texture);
  return texture;
}

export interface MarkerHandle {
  group: Group;
  /** Objects that can be clicked; they stay clickable when labels are off. */
  pickables: Object3D[];
  labels: Sprite[];
}

function makeSprite(title: string, color: string, subtitle: string | undefined, width: number): Sprite {
  const texture = labelTexture(title, color, subtitle);
  const material = new SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new Sprite(material);
  const aspect = texture.image ? (texture.image as HTMLCanvasElement).height / (texture.image as HTMLCanvasElement).width : 0.24;
  sprite.scale.set(width, width * aspect, 1);
  sprite.userData.baseScale = { x: width, y: width * aspect };
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 20;
  return sprite;
}

function lineBetween(from: Vector3, to: Vector3, color: string): Line {
  const geometry = new BufferGeometry().setFromPoints([from, to]);
  const material = new LineBasicMaterial({ color, transparent: true, opacity: 0.65, depthTest: false });
  const line = new Line(geometry, material);
  line.renderOrder = 19;
  return line;
}

export interface StructureMarkerOptions {
  /** Structure name plates. Markers stay visible when this is off. */
  labels: boolean;
  /** Depth stakes that tie an underground feature to the surface. */
  terrain: boolean;
  /** Per-key visibility from Settings. A missing key means visible. */
  visibility?: Record<string, boolean>;
}

export function createStructureMarkers(
  structures: StructureMarker[],
  options: StructureMarkerOptions = { labels: true, terrain: true },
): MarkerHandle {
  const group = new Group();
  const pickables: Object3D[] = [];
  const labels: Sprite[] = [];
  for (const structure of structures) {
    if (options.visibility && options.visibility[structure.key] === false) continue;
    const color = structureColor(structure);
    const y = structure.y ?? 70;
    const approximate = structure.source === 'generated' && (structure.key === 'geode' || structure.key === 'mineshaft');
    const sprite = makeSprite(structure.label, color, approximate ? 'approximate depth' : undefined, 12);
    sprite.position.set(structure.x, y + 12, structure.z);
    sprite.userData.structure = structure;
    sprite.userData.kind = 'structure';
    sprite.visible = options.labels;
    group.add(sprite);
    labels.push(sprite);

    // A depth stake makes underground features findable in the fly camera.
    if (options.terrain) {
      group.add(
        lineBetween(
          new Vector3(structure.x, y, structure.z),
          new Vector3(structure.x, y + 12, structure.z),
          color,
        ),
      );
    }
    const marker = new Mesh(
      new BoxGeometry(1.4, 1.4, 1.4),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false }),
    );
    marker.position.set(structure.x, y, structure.z);
    marker.renderOrder = 19;
    marker.userData.structure = structure;
    group.add(marker);
    pickables.push(marker);
    // Sprites are easier to hit at a distance and stay pickable too.
    pickables.push(sprite);
  }
  return { group, pickables, labels };
}

export function createWaypointMarkers(waypoints: Waypoint[], showLabels = true): MarkerHandle {
  const group = new Group();
  const pickables: Object3D[] = [];
  const labels: Sprite[] = [];
  for (const waypoint of waypoints) {
    if (!waypoint.visible) continue;
    const sprite = makeSprite(waypoint.name, waypoint.color, `${waypoint.x} ${waypoint.y} ${waypoint.z}`, 11);
    sprite.position.set(waypoint.x, waypoint.y + 11, waypoint.z);
    sprite.userData.waypoint = waypoint;
    sprite.userData.kind = 'waypoint';
    sprite.visible = showLabels;
    group.add(sprite);
    labels.push(sprite);
    const stem = lineBetween(
      new Vector3(waypoint.x, waypoint.y, waypoint.z),
      new Vector3(waypoint.x, waypoint.y + 11, waypoint.z),
      waypoint.color,
    );
    group.add(stem);
    const dot = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ color: waypoint.color, depthTest: false }),
    );
    dot.position.set(waypoint.x, waypoint.y + 0.5, waypoint.z);
    dot.userData.waypoint = waypoint;
    dot.renderOrder = 19;
    group.add(dot);
    pickables.push(dot, sprite);
  }
  return { group, pickables, labels };
}

export function createPlayerMarkers(players: LivePlayer[], showLabels = true): MarkerHandle {
  const group = new Group();
  const labels: Sprite[] = [];
  for (const player of players) {
    const sprite = makeSprite(player.name, '#58a6ff', `${Math.round(player.x)} ${Math.round(player.y)} ${Math.round(player.z)}`, 9);
    sprite.position.set(player.x, player.y + 3, player.z);
    sprite.userData.kind = 'player';
    sprite.visible = showLabels;
    group.add(sprite);
    labels.push(sprite);
    const body = new Mesh(
      new BoxGeometry(0.7, 1.8, 0.7),
      new MeshBasicMaterial({ color: '#58a6ff', depthTest: true }),
    );
    body.position.set(player.x, player.y + 0.9, player.z);
    group.add(body);
    group.add(lineBetween(new Vector3(player.x, player.y, player.z), new Vector3(player.x, player.y + 3, player.z), '#58a6ff'));
  }
  return { group, pickables: [], labels };
}

const STRUCTURE_COLORS: Record<string, string> = {
  village: '#e0b070',
  stronghold: '#8fb8dd',
  fortress: '#d06858',
  bastion: '#b08a6a',
  monument: '#4fc4cd',
  mansion: '#b07a52',
  ancient_city: '#5f8fa8',
  trial_chambers: '#6fa8c4',
  end_city: '#c9b3e0',
  mineshaft: '#a08a6a',
};

export function structureColor(structure: StructureMarker): string {
  return STRUCTURE_COLORS[structure.key] ?? '#8fb8dd';
}

export function setMarkerLabels(handle: MarkerHandle | null, visible: boolean) {
  if (!handle) return;
  for (const sprite of handle.labels) {
    sprite.userData.categoryOff = !visible;
    sprite.visible = visible;
  }
}

export function disposeMarkers(handle: MarkerHandle | null) {
  if (!handle) return;
  handle.group.traverse((child) => {
    if (child instanceof Sprite) {
      child.material.dispose();
    } else if (child instanceof Line) {
      child.geometry.dispose();
      (child.material as LineBasicMaterial).dispose();
    } else if (child instanceof Mesh) {
      child.geometry.dispose();
      (child.material as MeshBasicMaterial).dispose();
    }
  });
  handle.group.removeFromParent();
}

export function updateLabelScales(handles: (MarkerHandle | null)[], cameraPosition: Vector3) {
  for (const handle of handles) {
    if (!handle) continue;
    for (const sprite of handle.labels) {
      const base = sprite.userData.baseScale as { x: number; y: number } | undefined;
      if (!base) continue;
      const distance = cameraPosition.distanceTo(sprite.position);
      const isStructure = sprite.userData.kind === 'structure';
      if (isStructure && distance > 160) {
        sprite.visible = false;
        continue;
      }
      // Do not re-show a label that its category switched off.
      if (sprite.userData.categoryOff) continue;
      sprite.visible = true;
      const factor = Math.max(0.55, Math.min(1.8, distance / 42));
      sprite.scale.set(base.x * factor, base.y * factor, 1);
    }
  }
}

export function clearTextureCache() {
  for (const texture of textureCache.values()) texture.dispose();
  textureCache.clear();
}

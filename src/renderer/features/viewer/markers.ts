import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import type { StructureMarker, Waypoint } from '../../../shared/types';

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
  pickables: Sprite[];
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

export function createStructureMarkers(structures: StructureMarker[]): MarkerHandle {
  const group = new Group();
  const pickables: Sprite[] = [];
  for (const structure of structures) {
    const color = structureColor(structure);
    const y = structure.y ?? 70;
    const approximate = structure.source === 'generated' && (structure.key === 'geode' || structure.key === 'mineshaft');
    const sprite = makeSprite(structure.label, color, approximate ? 'approximate depth' : undefined, 12);
    sprite.position.set(structure.x, y + 12, structure.z);
    sprite.userData.structure = structure;
    group.add(sprite);
    pickables.push(sprite);

    // A depth stake makes underground features findable in the fly camera.
    group.add(
      lineBetween(
        new Vector3(structure.x, y, structure.z),
        new Vector3(structure.x, y + 12, structure.z),
        color,
      ),
    );
    const marker = new Mesh(
      new BoxGeometry(1.4, 1.4, 1.4),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false }),
    );
    marker.position.set(structure.x, y, structure.z);
    marker.renderOrder = 19;
    group.add(marker);
  }
  return { group, pickables };
}

export function createWaypointMarkers(waypoints: Waypoint[]): MarkerHandle {
  const group = new Group();
  const pickables: Sprite[] = [];
  for (const waypoint of waypoints) {
    if (!waypoint.visible) continue;
    const sprite = makeSprite(waypoint.name, waypoint.color, `${waypoint.x} ${waypoint.y} ${waypoint.z}`, 11);
    sprite.position.set(waypoint.x, waypoint.y + 11, waypoint.z);
    sprite.userData.waypoint = waypoint;
    group.add(sprite);
    pickables.push(sprite);
    group.add(
      lineBetween(
        new Vector3(waypoint.x, waypoint.y, waypoint.z),
        new Vector3(waypoint.x, waypoint.y + 11, waypoint.z),
        waypoint.color,
      ),
    );
  }
  return { group, pickables };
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
    for (const sprite of handle.pickables) {
      const base = sprite.userData.baseScale as { x: number; y: number } | undefined;
      if (!base) continue;
      const distance = cameraPosition.distanceTo(sprite.position);
      if (sprite.userData.structure && distance > 160) {
        sprite.visible = false;
        continue;
      }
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

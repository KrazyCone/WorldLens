import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension, Waypoint } from '../../../shared/types';

interface Props {
  waypoints: Waypoint[];
  selectedId: string | null;
  center: { x: number; z: number };
  dimension: Dimension;
  onSelect: (id: string) => void;
}

const HEIGHT = 214;
const PADDING = 18;

export function WaypointPlot({ waypoints, selectedId, center, dimension, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(300);
  const points = useMemo(
    () => waypoints.filter((waypoint) => waypoint.dimension === dimension),
    [waypoints, dimension],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const update = () => setWidth(Math.max(200, parent.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);

    const all = [...points.map((point) => ({ x: point.x, z: point.z })), { x: center.x, z: center.z }];
    let minX = Math.min(...all.map((point) => point.x));
    let maxX = Math.max(...all.map((point) => point.x));
    let minZ = Math.min(...all.map((point) => point.z));
    let maxZ = Math.max(...all.map((point) => point.z));
    const spanX = Math.max(maxX - minX, 256);
    const spanZ = Math.max(maxZ - minZ, 256);
    const midX = (minX + maxX) / 2;
    const midZ = (minZ + maxZ) / 2;
    minX = midX - spanX / 2;
    maxX = midX + spanX / 2;
    minZ = midZ - spanZ / 2;
    maxZ = midZ + spanZ / 2;
    const padX = (maxX - minX) * 0.08;
    const padZ = (maxZ - minZ) * 0.08;
    minX -= padX;
    maxX += padX;
    minZ -= padZ;
    maxZ += padZ;

    const scale = Math.min(
      (width - PADDING * 2) / Math.max(1, maxX - minX),
      (HEIGHT - PADDING * 2) / Math.max(1, maxZ - minZ),
    );
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetZ = (HEIGHT - (maxZ - minZ) * scale) / 2;
    const toScreen = (x: number, z: number) => ({
      x: offsetX + (x - minX) * scale,
      y: offsetZ + (z - minZ) * scale,
    });

    ctx.fillStyle = 'rgba(127, 140, 155, 0.06)';
    ctx.fillRect(0, 0, width, HEIGHT);

    ctx.strokeStyle = 'rgba(127, 140, 155, 0.16)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = (width / 4) * i;
      const y = (HEIGHT / 4) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, HEIGHT);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const origin = toScreen(center.x, center.z);
    ctx.strokeStyle = 'rgba(127, 140, 155, 0.5)';
    ctx.beginPath();
    ctx.moveTo(origin.x - 6, origin.y);
    ctx.lineTo(origin.x + 6, origin.y);
    ctx.moveTo(origin.x, origin.y - 6);
    ctx.lineTo(origin.x, origin.y + 6);
    ctx.stroke();

    for (const waypoint of points) {
      const screen = toScreen(waypoint.x, waypoint.z);
      const selected = waypoint.id === selectedId;
      ctx.globalAlpha = waypoint.visible ? 1 : 0.35;
      if (selected) {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fill();
        ctx.strokeStyle = waypoint.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = waypoint.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (selected) {
        const label = waypoint.name;
        ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
        const textWidth = ctx.measureText(label).width;
        const boxX = Math.min(Math.max(4, screen.x + 10), width - textWidth - 12);
        const boxY = Math.min(Math.max(14, screen.y - 8), HEIGHT - 6);
        ctx.fillStyle = 'rgba(12, 16, 22, 0.82)';
        ctx.fillRect(boxX - 4, boxY - 12, textWidth + 8, 16);
        ctx.fillStyle = '#e6edf3';
        ctx.fillText(label, boxX, boxY);
      }
      ctx.globalAlpha = 1;
    }

    if (!points.length) {
      ctx.fillStyle = 'rgba(154, 168, 182, 0.85)';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No waypoints in this dimension yet', width / 2, HEIGHT - 14);
      ctx.textAlign = 'left';
    }

    const clickHandler = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      let best: { id: string; distance: number } | null = null;
      for (const waypoint of points) {
        const screen = toScreen(waypoint.x, waypoint.z);
        const distance = Math.hypot(screen.x - x, screen.y - y);
        if (distance <= 12 && (!best || distance < best.distance)) best = { id: waypoint.id, distance };
      }
      if (best) onSelect(best.id);
    };
    canvas.addEventListener('click', clickHandler);
    return () => canvas.removeEventListener('click', clickHandler);
  }, [points, selectedId, center, width, onSelect]);

  return (
    <div className="wp-plot">
      <canvas ref={canvasRef} style={{ width: '100%', height: HEIGHT }} aria-label="Waypoint positions" />
      <div className="wp-plot-legend">
        <span>
          <span className="wp-cross" /> World centre
        </span>
        <span>{points.length} shown</span>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension, LivePlayer } from '../../../shared/types';

interface Props {
  players: LivePlayer[];
  center: { x: number; z: number };
  dimension: Dimension;
}

const HEIGHT = 240;
const PADDING = 20;

const DIM_COLORS: Record<Dimension, string> = {
  overworld: '#3fbf8f',
  nether: '#e05f6b',
  end: '#b98cf0',
};

export function PlayerPlot({ players, center, dimension }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(360);
  const visible = useMemo(
    () => players.filter((player) => player.dimension === dimension),
    [players, dimension],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const update = () => setWidth(Math.max(240, parent.clientWidth));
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
    ctx.fillStyle = 'rgba(127, 140, 155, 0.06)';
    ctx.fillRect(0, 0, width, HEIGHT);

    let minX = center.x;
    let maxX = center.x;
    let minZ = center.z;
    let maxZ = center.z;
    for (const player of visible) {
      minX = Math.min(minX, player.x);
      maxX = Math.max(maxX, player.x);
      minZ = Math.min(minZ, player.z);
      maxZ = Math.max(maxZ, player.z);
    }
    const spanX = Math.max(maxX - minX, 256);
    const spanZ = Math.max(maxZ - minZ, 256);
    const midX = (minX + maxX) / 2;
    const midZ = (minZ + maxZ) / 2;
    minX = midX - spanX / 2;
    maxX = midX + spanX / 2;
    minZ = midZ - spanZ / 2;
    maxZ = midZ + spanZ / 2;
    const padX = (maxX - minX) * 0.1;
    const padZ = (maxZ - minZ) * 0.1;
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

    ctx.strokeStyle = 'rgba(127, 140, 155, 0.16)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo((width / 4) * i, 0);
      ctx.lineTo((width / 4) * i, HEIGHT);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (HEIGHT / 4) * i);
      ctx.lineTo(width, (HEIGHT / 4) * i);
      ctx.stroke();
    }

    const origin = toScreen(center.x, center.z);
    ctx.strokeStyle = 'rgba(127, 140, 155, 0.55)';
    ctx.beginPath();
    ctx.moveTo(origin.x - 7, origin.y);
    ctx.lineTo(origin.x + 7, origin.y);
    ctx.moveTo(origin.x, origin.y - 7);
    ctx.lineTo(origin.x, origin.y + 7);
    ctx.stroke();
    ctx.fillStyle = 'rgba(154, 168, 182, 0.9)';
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('world centre', origin.x + 9, origin.y + 3);

    const color = DIM_COLORS[dimension];
    for (const player of visible) {
      const screen = toScreen(player.x, player.z);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, player.host ? 7 : 6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = player.host ? 2 : 1;
      ctx.strokeStyle = player.host ? '#f4c95d' : 'rgba(0, 0, 0, 0.4)';
      ctx.stroke();
      const label = player.name;
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      const textWidth = ctx.measureText(label).width;
      const boxX = Math.min(Math.max(4, screen.x + 10), width - textWidth - 10);
      const boxY = Math.min(Math.max(14, screen.y - 8), HEIGHT - 6);
      ctx.fillStyle = 'rgba(12, 16, 22, 0.78)';
      ctx.fillRect(boxX - 4, boxY - 12, textWidth + 8, 16);
      ctx.fillStyle = '#e6edf3';
      ctx.fillText(label, boxX, boxY);
    }

    if (!visible.length) {
      ctx.fillStyle = 'rgba(154, 168, 182, 0.9)';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No player positions reported for this dimension', width / 2, HEIGHT - 16);
      ctx.textAlign = 'left';
    }

    const yawMarker = visible.find((player) => player.name);
    if (yawMarker) {
      const screen = toScreen(yawMarker.x, yawMarker.z);
      const radians = ((yawMarker.yaw - 90) * Math.PI) / 180;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y);
      ctx.lineTo(screen.x + Math.cos(radians) * 16, screen.y + Math.sin(radians) * 16);
      ctx.stroke();
    }
  }, [visible, center, width, dimension]);

  return (
    <div className="live-plot">
      <canvas ref={canvasRef} style={{ width: '100%', height: HEIGHT }} aria-label="Live player positions" />
      <div className="live-plot-legend">
        <span>
          <span className="live-dot" style={{ background: DIM_COLORS[dimension] }} /> Player
        </span>
        <span>
          <span className="live-dot" style={{ background: 'transparent', border: '2px solid #f4c95d' }} /> Host
        </span>
        <span className="faint">Schematic plot, not terrain</span>
      </div>
    </div>
  );
}

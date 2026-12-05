import { useEffect, useRef, useState } from 'react';
import type { Hit } from './types';

interface Props {
  hits: Hit[];
  selected: Hit | null;
  onSelect: (hit: Hit | null) => void;
  centerX: number;
  centerZ: number;
  radiusBlocks: number;
  minY: number;
  maxY: number;
}

interface ScreenHit {
  hit: Hit;
  px: number;
  py: number;
}

const PAD = { left: 46, right: 14, top: 12, bottom: 24 };

export function SectionView({ hits, selected, onSelect, centerX, centerZ, radiusBlocks, minY, maxY }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const screenHits = useRef<ScreenHit[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<{ label: string; left: number; top: number } | null>(null);
  const lastMove = useRef(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: container.clientWidth, height: container.clientHeight });
    });
    observer.observe(container);
    setSize({ width: container.clientWidth, height: container.clientHeight });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const styles = getComputedStyle(document.documentElement);
    const panel = styles.getPropertyValue('--panel').trim() || '#151a21';
    const line = styles.getPropertyValue('--line').trim() || '#252d38';
    const textDim = styles.getPropertyValue('--text-dim').trim() || '#9aa8b6';
    const textFaint = styles.getPropertyValue('--text-faint').trim() || '#6b7785';
    const accent = styles.getPropertyValue('--accent').trim() || '#3fbf8f';

    ctx.clearRect(0, 0, size.width, size.height);
    ctx.fillStyle = panel;
    ctx.fillRect(0, 0, size.width, size.height);

    const plotW = Math.max(10, size.width - PAD.left - PAD.right);
    const plotH = Math.max(10, size.height - PAD.top - PAD.bottom);
    const xFor = (x: number) => PAD.left + ((x - (centerX - radiusBlocks)) / (radiusBlocks * 2)) * plotW;
    const yFor = (y: number) => PAD.top + ((maxY - y) / Math.max(1, maxY - minY)) * plotH;

    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = textFaint;

    const stepY = Math.max(16, Math.round((maxY - minY) / 8 / 16) * 16);
    for (let y = Math.ceil(minY / stepY) * stepY; y <= maxY; y += stepY) {
      const py = yFor(y);
      ctx.beginPath();
      ctx.moveTo(PAD.left, py);
      ctx.lineTo(PAD.left + plotW, py);
      ctx.stroke();
      ctx.fillText(String(y), 6, py + 3);
    }

    ctx.textAlign = 'center';
    const stepX = Math.max(64, Math.round((radiusBlocks * 2) / 6 / 16) * 16);
    for (let x = Math.ceil((centerX - radiusBlocks) / stepX) * stepX; x <= centerX + radiusBlocks; x += stepX) {
      const px = xFor(x);
      ctx.beginPath();
      ctx.moveTo(px, PAD.top);
      ctx.lineTo(px, PAD.top + plotH);
      ctx.stroke();
      ctx.fillText(String(Math.round(x)), px, size.height - 8);
    }
    ctx.textAlign = 'left';

    const zeroX = xFor(centerX);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(zeroX, PAD.top);
    ctx.lineTo(zeroX, PAD.top + plotH);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const list: ScreenHit[] = [];
    const drawLimit = 20000;
    for (const hit of hits.length > drawLimit ? hits.slice(0, drawLimit) : hits) {
      const px = xFor(hit.x);
      const py = yFor(hit.y);
      if (px < PAD.left - 2 || px > PAD.left + plotW + 2 || py < PAD.top - 2 || py > PAD.top + plotH + 2) continue;
      list.push({ hit, px, py });
      ctx.fillStyle = `rgb(${hit.color[0]},${hit.color[1]},${hit.color[2]})`;
      ctx.beginPath();
      ctx.arc(px, py, selected?.id === hit.id ? 4 : 2.1, 0, Math.PI * 2);
      ctx.fill();
      if (selected?.id === hit.id) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }
    screenHits.current = list;

    ctx.fillStyle = textDim;
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`Y ${minY}–${maxY} · Z ≈ ${Math.round(centerZ)}`, PAD.left + 4, 11);
  }, [size, hits, selected, centerX, centerZ, radiusBlocks, minY, maxY]);

  const pickAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best: ScreenHit | null = null;
    let bestDistance = 9;
    for (const entry of screenHits.current) {
      const distance = Math.hypot(entry.px - px, entry.py - py);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = entry;
      }
    }
    return best?.hit ?? null;
  };

  return (
    <div className="xray-section" ref={containerRef}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block' }}
        onPointerMove={(event) => {
          const now = performance.now();
          if (now - lastMove.current < 50) return;
          lastMove.current = now;
          const hit = pickAt(event.clientX, event.clientY);
          if (!hit) {
            setHover(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setHover({ label: `${hit.label} · ${hit.x}, ${hit.y}, ${hit.z}`, left: event.clientX - rect.left + 12, top: event.clientY - rect.top + 10 });
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(event) => onSelect(pickAt(event.clientX, event.clientY))}
      />
      {hover && (
        <div className="xray-hover" style={{ left: hover.left, top: hover.top }}>
          {hover.label}
        </div>
      )}
      {hits.length === 0 && <div className="xray-section-empty">No hits to plot yet.</div>}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { StructureMarker } from '../../../shared/types';
import { formatBlocks, formatDistance, structureColor } from './structureMeta';

interface Props {
  results: StructureMarker[];
  center: { x: number; z: number };
  radius: number;
  selectedId: string | null;
  onSelect: (marker: StructureMarker) => void;
}

export function StructureMiniMap({ results, center, radius, selectedId, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(300);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 300;
      setSize(Math.max(180, Math.min(460, Math.round(width))));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeTick((value) => value + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    return () => observer.disconnect();
  }, []);

  const dots = useMemo(() => {
    const scale = radius > 0 ? (size / 2 - 14) / radius : 0;
    return results
      .filter((marker) => Math.hypot(marker.x - center.x, marker.z - center.z) <= radius)
      .map((marker) => ({
        marker,
        px: size / 2 + (marker.x - center.x) * scale,
        py: size / 2 - (marker.z - center.z) * scale,
      }));
  }, [results, center.x, center.z, radius, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const styles = getComputedStyle(document.documentElement);
    const panel = styles.getPropertyValue('--panel-2').trim() || '#1a2029';
    const line = styles.getPropertyValue('--line-strong').trim() || '#33404f';
    const faint = styles.getPropertyValue('--text-faint').trim() || '#6b7785';
    const accent = styles.getPropertyValue('--accent').trim() || '#3fbf8f';

    context.clearRect(0, 0, size, size);
    context.fillStyle = panel;
    context.fillRect(0, 0, size, size);

    const centre = size / 2;
    context.strokeStyle = line;
    context.globalAlpha = 0.55;
    context.lineWidth = 1;
    for (const fraction of [0.5, 1]) {
      context.beginPath();
      context.arc(centre, centre, (size / 2 - 14) * fraction, 0, Math.PI * 2);
      context.stroke();
    }
    context.beginPath();
    context.moveTo(centre, 12);
    context.lineTo(centre, size - 12);
    context.moveTo(12, centre);
    context.lineTo(size - 12, centre);
    context.globalAlpha = 0.28;
    context.stroke();

    context.globalAlpha = 0.9;
    context.fillStyle = faint;
    context.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    context.textAlign = 'right';
    context.fillText(formatBlocks(radius), size - 10, centre - 6);
    context.fillText(formatBlocks(radius / 2), size - 10, centre - (size / 2 - 14) / 2 - 6);

    context.textAlign = 'left';
    context.fillStyle = faint;
    context.fillText('N', centre + 5, 20);

    context.strokeStyle = accent;
    context.fillStyle = accent;
    context.globalAlpha = 1;
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(centre, centre, 3.5, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(centre - 8, centre);
    context.lineTo(centre + 8, centre);
    context.moveTo(centre, centre - 8);
    context.lineTo(centre, centre + 8);
    context.stroke();

    const selectedDot = dots.find((dot) => dot.marker.id === selectedId);
    if (selectedDot) {
      context.setLineDash([3, 4]);
      context.globalAlpha = 0.5;
      context.beginPath();
      context.moveTo(centre, centre);
      context.lineTo(selectedDot.px, selectedDot.py);
      context.stroke();
      context.setLineDash([]);
    }

    for (const dot of dots) {
      context.globalAlpha = selectedId && selectedId !== dot.marker.id ? 0.72 : 1;
      context.fillStyle = structureColor(dot.marker.key);
      const isSelected = dot.marker.id === selectedId;
      const isHovered = dot.marker.id === hoveredId;
      context.beginPath();
      context.arc(dot.px, dot.py, isSelected ? 5 : isHovered ? 4.2 : 3, 0, Math.PI * 2);
      context.fill();
      if (isSelected) {
        context.strokeStyle = '#ffffff';
        context.globalAlpha = 0.9;
        context.lineWidth = 1.4;
        context.stroke();
      }
    }
    context.globalAlpha = 1;
  }, [dots, radius, selectedId, hoveredId, size, themeTick]);

  const hovered = dots.find((dot) => dot.marker.id === hoveredId)?.marker;

  const nearestAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let nearest: { marker: StructureMarker; distance: number } | null = null;
    for (const dot of dots) {
      const distance = Math.hypot(dot.px - x, dot.py - y);
      if (!nearest || distance < nearest.distance) nearest = { marker: dot.marker, distance };
    }
    return nearest && nearest.distance <= 12 ? nearest.marker : null;
  };

  return (
    <div className="st-minimap" ref={wrapRef} style={{ height: size }}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Structure map showing ${dots.length} results within ${formatBlocks(radius)} blocks`}
        onMouseMove={(event) => {
          const marker = nearestAt(event.clientX, event.clientY);
          setHoveredId(marker?.id ?? null);
          if (canvasRef.current) canvasRef.current.style.cursor = marker ? 'pointer' : 'crosshair';
        }}
        onMouseLeave={() => setHoveredId(null)}
        onClick={(event) => {
          const marker = nearestAt(event.clientX, event.clientY);
          if (marker) onSelect(marker);
        }}
      />
      {hovered && (
        <div
          className="st-minimap-tip"
          style={{
            left: Math.min(
              Math.max(
                12,
                size / 2 + (hovered.x - center.x) * ((size / 2 - 14) / (radius || 1)),
              ),
              size - 150,
            ),
            top: Math.min(
              Math.max(
                12,
                size / 2 - (hovered.z - center.z) * ((size / 2 - 14) / (radius || 1)) - 34,
              ),
              size - 44,
            ),
          }}
        >
          <strong>{hovered.label}</strong>
          <span>
            {hovered.x}, {hovered.z} · {formatDistance(Math.hypot(hovered.x - center.x, hovered.z - center.z))}
          </span>
        </div>
      )}
      <div className="st-minimap-foot">
        <span className="mono">X {formatBlocks(center.x)} · Z {formatBlocks(center.z)}</span>
        <div className="spacer" />
        <span className="faint">{dots.length} plotted</span>
      </div>
    </div>
  );
}

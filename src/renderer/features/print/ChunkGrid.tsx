import { useEffect, useRef } from 'react';

interface ChunkGridProps {
  center: { cx: number; cz: number };
  size: number;
  selected: Set<string>;
  onPaint: (cx: number, cz: number, add: boolean) => void;
  disabled?: boolean;
}

export function ChunkGrid({ center, size, selected, onPaint, disabled }: ChunkGridProps) {
  const painting = useRef<boolean | null>(null);
  const half = Math.floor(size / 2);
  const cell = size <= 12 ? 17 : size <= 16 ? 12 : size <= 20 ? 9 : 8;

  useEffect(() => {
    const stop = () => {
      painting.current = null;
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);

  const cells = [];
  for (let dz = -half; dz < size - half; dz++) {
    for (let dx = -half; dx < size - half; dx++) {
      const cx = center.cx + dx;
      const cz = center.cz + dz;
      const key = `${cx},${cz}`;
      const isSelected = selected.has(key);
      cells.push(
        <button
          key={key}
          type="button"
          className={`print-cell ${isSelected ? 'selected' : ''} ${cx === center.cx && cz === center.cz ? 'center' : ''}`}
          style={{ width: cell, height: cell }}
          title={`Chunk ${cx}, ${cz} (blocks ${cx * 16}–${cx * 16 + 15})`}
          aria-label={`Chunk ${cx}, ${cz}`}
          aria-pressed={isSelected}
          disabled={disabled}
          onPointerDown={(event) => {
            if (disabled) return;
            event.preventDefault();
            const add = !isSelected;
            painting.current = add;
            onPaint(cx, cz, add);
          }}
          onPointerEnter={() => {
            if (disabled || painting.current == null) return;
            onPaint(cx, cz, painting.current);
          }}
        />,
      );
    }
  }

  return (
    <div className="print-grid-wrap">
      <div className="print-grid-labels">
        <span>N</span>
        <span>S</span>
        <span>W</span>
        <span>E</span>
      </div>
      <div
        className="print-grid"
        style={{ gridTemplateColumns: `repeat(${size}, ${cell}px)`, gridTemplateRows: `repeat(${size}, ${cell}px)` }}
        onPointerLeave={() => {
          painting.current = null;
        }}
      >
        {cells}
      </div>
    </div>
  );
}

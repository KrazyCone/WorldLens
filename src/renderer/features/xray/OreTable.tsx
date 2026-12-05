import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import type { Hit } from './types';

type SortKey = 'distance' | 'y' | 'block';

const LIMIT = 500;

interface Props {
  hits: Hit[];
  selected: Hit | null;
  onSelect: (hit: Hit) => void;
  onFocus: (hit: Hit) => void;
}

export function OreTable({ hits, selected, onSelect, onFocus }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>('distance');
  const [ascending, setAscending] = useState(true);

  const sorted = useMemo(() => {
    const copy = [...hits];
    copy.sort((a, b) => {
      if (sortKey === 'distance') return a.distance - b.distance;
      if (sortKey === 'y') return a.y - b.y;
      return a.label.localeCompare(b.label);
    });
    if (!ascending) copy.reverse();
    return copy;
  }, [hits, sortKey, ascending]);

  if (!hits.length) {
    return (
      <div className="xray-table-empty">
        <Icon name="gem" size={22} style={{ opacity: 0.5 }} />
        <div>No results yet.</div>
        <div className="hint">Choose blocks, set the area and run a scan. Hits appear here with coordinates and distance.</div>
      </div>
    );
  }

  const shown = sorted.slice(0, LIMIT);

  const header = (key: SortKey, label: string) => (
    <button
      className={`xray-th ${sortKey === key ? 'active' : ''}`}
      onClick={() => {
        if (sortKey === key) setAscending(!ascending);
        else {
          setSortKey(key);
          setAscending(true);
        }
      }}
    >
      {label}
      {sortKey === key && (
        <Icon name="chevronDown" size={11} style={{ transform: ascending ? undefined : 'rotate(180deg)' }} />
      )}
    </button>
  );

  return (
    <div className="xray-table-wrap">
      <div className="xray-table-head">
        {header('block', 'Block')}
        {header('y', 'Y')}
        <span className="xray-th static">Coordinates</span>
        {header('distance', 'Distance')}
        <span className="xray-th static">Source</span>
        <span className="xray-th static" />
      </div>
      <div className="xray-table-body">
        {shown.map((hit) => (
          <div
            key={hit.id}
            className={`xray-tr ${selected?.id === hit.id ? 'active' : ''}`}
            onClick={() => onSelect(hit)}
            onDoubleClick={() => onFocus(hit)}
            role="row"
            tabIndex={0}
            onKeyDown={(event) => event.key === 'Enter' && onSelect(hit)}
          >
            <span className="xray-td name">
              <span className="xray-dot" style={{ background: `rgb(${hit.color.join(',')})` }} />
              <span title={hit.engineOre ? `${hit.label} (${hit.engineOre})` : hit.label}>{hit.label}</span>
            </span>
            <span className="xray-td mono">{hit.y}</span>
            <span className="xray-td mono coords">
              {hit.x}, {hit.z}
            </span>
            <span className="xray-td mono">{Math.round(hit.distance)}</span>
            <span className="xray-td">
              <span className={`badge ${hit.verified ? 'accent' : 'warn'}`}>{hit.verified ? 'verified' : 'predicted'}</span>
            </span>
            <span className="xray-td">
              <button
                className="btn ghost icon"
                title="Focus in 3D"
                aria-label="Focus in 3D"
                onClick={(event) => {
                  event.stopPropagation();
                  onFocus(hit);
                }}
              >
                <Icon name="target" size={13} />
              </button>
            </span>
          </div>
        ))}
      </div>
      <div className="xray-table-foot">
        Showing {shown.length.toLocaleString()} of {hits.length.toLocaleString()} hits
        {hits.length > LIMIT ? ' · narrow the filters for the full list' : ''}
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { blockColor, prettyBlockName } from '../../world/blocks';
import type { BlockOption } from './types';

interface Props {
  options: BlockOption[];
  selected: string[];
  onToggle: (block: string) => void;
  searchable?: boolean;
  note?: string;
  allowCustom?: boolean;
  onAddCustom?: (block: string) => void;
}

export function BlockPicker({ options, selected, onToggle, searchable, note, allowCustom, onAddCustom }: Props) {
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState('');

  const selectedOptions = useMemo(
    () =>
      selected.map(
        (block) =>
          options.find((option) => option.block === block) ?? {
            block,
            label: prettyBlockName(block),
            color: blockColor(block),
            engineIds: [],
          },
      ),
    [options, selected],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter((option) => option.block.includes(term) || option.label.toLowerCase().includes(term));
  }, [options, query]);

  const visible = searchable ? filtered.slice(0, 220) : filtered;

  return (
    <div className="xray-picker">
      {selectedOptions.length > 0 && (
        <div className="xray-selected">
          {selectedOptions.map((option) => (
            <button key={option.block} className="xray-chip active" onClick={() => onToggle(option.block)} title={`Remove ${option.label}`}>
              <span className="xray-dot" style={{ background: `rgb(${option.color.join(',')})` }} />
              {option.label}
              <Icon name="close" size={10} />
            </button>
          ))}
        </div>
      )}

      {searchable && (
        <div className="xray-search">
          <Icon name="search" size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter blocks…"
            aria-label="Filter blocks"
          />
        </div>
      )}

      {searchable ? (
        <div className="xray-block-list">
          {visible.map((option) => {
            const active = selected.includes(option.block);
            return (
              <button
                key={option.block}
                className={`xray-block-row ${active ? 'active' : ''}`}
                onClick={() => onToggle(option.block)}
                title={option.block}
              >
                <span className="xray-check">{active && <Icon name="check" size={11} />}</span>
                <span className="xray-dot" style={{ background: `rgb(${option.color.join(',')})` }} />
                <span className="xray-block-label">{option.label}</span>
                <span className="mono tiny faint">{option.block}</span>
              </button>
            );
          })}
          {!visible.length && <div className="hint" style={{ padding: '6px 2px' }}>No block in this area matches “{query}”.</div>}
        </div>
      ) : (
        <div className="xray-chips">
          {visible.map((option) => {
            const active = selected.includes(option.block);
            return (
              <button
                key={option.block}
                className={`xray-chip ${active ? 'active' : ''}`}
                onClick={() => onToggle(option.block)}
                title={option.block}
              >
                <span className="xray-dot" style={{ background: `rgb(${option.color.join(',')})` }} />
                {option.label}
              </button>
            );
          })}
          {!visible.length && <div className="hint">No ores available for this dimension.</div>}
        </div>
      )}

      {allowCustom && onAddCustom && (
        <div className="xray-custom">
          <input
            className="input mono"
            value={custom}
            placeholder="namespace:block_id"
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              const value = custom.trim();
              if (value) {
                onAddCustom(value);
                setCustom('');
              }
            }}
          />
          <button
            className="btn sm"
            onClick={() => {
              const value = custom.trim();
              if (!value) return;
              onAddCustom(value);
              setCustom('');
            }}
          >
            Add
          </button>
        </div>
      )}

      {note && <div className="hint">{note}</div>}
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { Dimension } from '../../../shared/types';
import { Button, ColorPicker, Field, Modal, NumberInput, TextInput } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { useApp, WAYPOINT_COLORS, WAYPOINT_ICONS } from '../../state/store';

export interface WaypointDraft {
  x: number;
  z: number;
  y: number;
  name?: string;
}

const ICON_ALIASES: Record<string, string> = {
  star: 'sparkles',
  home: 'box',
  spawn: 'compass',
  skull: 'alert',
};

const displayIcon = (name: string) => ICON_ALIASES[name] ?? name;

interface Props {
  draft: WaypointDraft | null;
  dimension: Dimension;
  onClose: () => void;
}

export function WaypointDialog({ draft, dimension, onClose }: Props) {
  const addWaypoint = useApp((state) => state.addWaypoint);
  const [name, setName] = useState('');
  const [x, setX] = useState(0);
  const [y, setY] = useState(64);
  const [z, setZ] = useState(0);
  const [color, setColor] = useState(WAYPOINT_COLORS[0]);
  const [icon, setIcon] = useState(WAYPOINT_ICONS[0]);
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draft) return;
    setName(draft.name ?? '');
    setX(draft.x);
    setY(draft.y || 64);
    setZ(draft.z);
    setError(null);
    setColor(WAYPOINT_COLORS[0]);
    setIcon(WAYPOINT_ICONS[0]);
    setDescription('');
  }, [draft]);

  if (!draft) return null;

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the waypoint a name.');
      return;
    }
    addWaypoint({
      name: trimmed,
      x: Math.round(x),
      y: Math.round(y),
      z: Math.round(z),
      dimension,
      color,
      icon,
      description: description.trim(),
      visible: true,
      source: 'worldlens',
    });
    onClose();
  };

  return (
    <Modal
      title="New waypoint"
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="save" onClick={save}>
            Create waypoint
          </Button>
        </>
      }
    >
      <Field label="Name">
        <TextInput value={name} onChange={setName} placeholder="Diamond base" onEnter={save} />
      </Field>
      <div className="grid cols-3">
        <Field label="X">
          <NumberInput value={x} onChange={setX} />
        </Field>
        <Field label="Y">
          <NumberInput value={y} onChange={setY} min={-2032} max={2032} />
        </Field>
        <Field label="Z">
          <NumberInput value={z} onChange={setZ} />
        </Field>
      </div>
      <Field label="Colour">
        <ColorPicker colors={WAYPOINT_COLORS} value={color} onChange={setColor} />
      </Field>
      <Field label="Icon">
        <div className="row wrap" style={{ gap: 6 }}>
          {WAYPOINT_ICONS.map((candidate) => (
            <button
              key={candidate}
              type="button"
              onClick={() => setIcon(candidate)}
              aria-label={candidate}
              title={candidate}
              className={`btn icon ${icon === candidate ? 'primary' : 'ghost'}`}
            >
              <Icon name={displayIcon(candidate)} size={14} />
            </button>
          ))}
        </div>
      </Field>
      <Field label="Description" hint="Optional. Shown in the waypoint list and inspector.">
        <textarea className="textarea" value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <div className="row">
        <Icon name="info" size={13} className="faint" />
        <span className="hint">
          Saved in {dimension === 'overworld' ? 'the Overworld' : dimension === 'nether' ? 'the Nether' : 'the End'}.
        </span>
      </div>
      {error && (
        <div className="hint" style={{ color: 'var(--danger)' }}>
          {error}
        </div>
      )}
    </Modal>
  );
}

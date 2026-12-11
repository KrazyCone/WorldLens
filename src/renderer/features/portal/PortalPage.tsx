import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Field, KeyValue, Panel, TextInput } from '../../components/ui';
import type { PageProps } from '../../app/pages/types';
import {
  copySummary,
  formatExact,
  outsideWorldBorder,
  parseCoordinate,
  PORTAL_SEARCH_SIZE,
  solvePortal,
  toBlock,
  type PortalDimension,
  type PortalSolution,
} from './portalMath';
import './portal.css';

type Axis = 'x' | 'z';
interface RawPoint {
  x: string;
  z: string;
}

const DIMENSION_LABEL: Record<PortalDimension, string> = {
  overworld: 'Overworld',
  nether: 'Nether',
};

function invalidCoordinate(text: string): boolean {
  return text.trim().length > 0 && parseCoordinate(text) === null;
}

function coordinatePair(point: { x: number; z: number }): string {
  return `X ${point.x} · Z ${point.z}`;
}

function PortalDiagram({ solution }: { solution: PortalSolution | null }) {
  const width = 760;
  const height = 330;
  const panelW = 300;
  const panelH = 220;
  const top = 54;
  const leftX = 40;
  const rightX = width - panelW - 40;
  const centerY = top + panelH / 2;
  const leftCenterX = leftX + panelW / 2;
  const rightCenterX = rightX + panelW / 2;
  const overHalf = 1280;
  const netherHalf = overHalf / 8;
  const radius = 128;

  const gridLines = (x: number, halfLabel: string) => {
    const rows = [1, 2, 3].map((step) => top + (panelH / 4) * step);
    const columns = [1, 2, 3].map((step) => x + (panelW / 4) * step);
    return (
      <g className="portal-grid">
        {rows.map((y) => (
          <line key={`h${y}`} x1={x} y1={y} x2={x + panelW} y2={y} />
        ))}
        {columns.map((column) => (
          <line key={`v${column}`} x1={column} y1={top} x2={column} y2={top + panelH} />
        ))}
        <text x={x + 8} y={top + panelH - 8} className="portal-scale-label">
          {halfLabel}
        </text>
      </g>
    );
  };

  const searchRect = (panelX: number, half: number, destination: PortalDimension) => {
    const halfPx = (radius / half) * (panelW / 2);
    const centerX = panelX + panelW / 2;
    const className = solution?.from === destination ? 'portal-search active' : 'portal-search';
    return (
      <rect
        className={className}
        x={centerX - halfPx}
        y={centerY - halfPx}
        width={halfPx * 2}
        height={halfPx * 2}
        rx={6}
      >
        <title>{`${destination === 'nether' ? 'Nether' : 'Overworld'} portal search area · ${PORTAL_SEARCH_SIZE} × ${PORTAL_SEARCH_SIZE} blocks`}</title>
      </rect>
    );
  };

  return (
    <svg
      className="portal-diagram"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Diagram of the linked Overworld and Nether portal positions"
    >
      <text x={leftX} y={28} className="portal-panel-title">
        Overworld
      </text>
      <text x={leftX + panelW} y={28} textAnchor="end" className="portal-panel-title dim">
        1 block = 1 block
      </text>
      <text x={rightX} y={28} className="portal-panel-title nether">
        Nether
      </text>
      <text x={rightX + panelW} y={28} textAnchor="end" className="portal-panel-title dim">
        1 block = 8 Overworld blocks
      </text>

      <rect className="portal-frame" x={leftX} y={top} width={panelW} height={panelH} rx={10} />
      <rect className="portal-frame" x={rightX} y={top} width={panelW} height={panelH} rx={10} />
      {gridLines(leftX, '±1280 blocks')}
      {gridLines(rightX, '±160 blocks')}

      {searchRect(leftX, overHalf, 'overworld')}
      {searchRect(rightX, netherHalf, 'nether')}

      <line
        className="portal-connector"
        x1={leftCenterX + 16}
        y1={centerY}
        x2={rightCenterX - 16}
        y2={centerY}
      />
      <rect className="portal-ratio-chip" x={(leftCenterX + rightCenterX) / 2 - 42} y={centerY - 44} width={84} height={26} rx={13} />
      <text x={(leftCenterX + rightCenterX) / 2} y={centerY - 26} textAnchor="middle" className="portal-ratio-text">
        {solution?.from === 'nether' ? '× 8' : '÷ 8'}
      </text>

      <g className="portal-point-group">
        <circle cx={leftCenterX} cy={centerY} r={7} className="portal-point overworld" />
        <circle cx={leftCenterX} cy={centerY} r={15} className="portal-point-ring" />
        <text x={leftCenterX} y={centerY - 24} textAnchor="middle" className="portal-coordinate">
          X {solution?.overworld.x ?? '—'} · Z {solution?.overworld.z ?? '—'}
        </text>
      </g>
      <g className="portal-point-group">
        <circle cx={rightCenterX} cy={centerY} r={7} className="portal-point nether" />
        <circle cx={rightCenterX} cy={centerY} r={15} className="portal-point-ring" />
        <text x={rightCenterX} y={centerY - 24} textAnchor="middle" className="portal-coordinate">
          X {solution?.nether.x ?? '—'} · Z {solution?.nether.z ?? '—'}
        </text>
      </g>

      <text x={leftCenterX} y={top + panelH + 24} textAnchor="middle" className="portal-legend">
        Search cube is shown on the destination side
      </text>
      <text x={rightCenterX} y={top + panelH + 24} textAnchor="middle" className="portal-legend">
        Nearest portal within ±128 blocks wins
      </text>
    </svg>
  );
}

export function PortalPage(_props: PageProps) {
  const [from, setFrom] = useState<PortalDimension>('overworld');
  const [overworld, setOverworld] = useState<RawPoint>({ x: '0', z: '0' });
  const [nether, setNether] = useState<RawPoint>({ x: '0', z: '0' });
  const [copyState, setCopyState] = useState('');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const edit = (dimension: PortalDimension, axis: Axis, text: string) => {
    setFrom(dimension);
    const value = parseCoordinate(text);
    setCopyState('');
    if (dimension === 'overworld') {
      setOverworld((previous) => ({ ...previous, [axis]: text }));
      setNether((previous) => ({ ...previous, [axis]: value == null ? '' : String(toBlock(value / 8)) }));
    } else {
      setNether((previous) => ({ ...previous, [axis]: text }));
      setOverworld((previous) => ({ ...previous, [axis]: value == null ? '' : String(toBlock(value * 8)) }));
    }
  };

  const source = from === 'overworld' ? overworld : nether;
  const sourceX = parseCoordinate(source.x);
  const sourceZ = parseCoordinate(source.z);
  const solution = sourceX != null && sourceZ != null ? solvePortal(from, sourceX, sourceZ) : null;
  const destination: PortalDimension = from === 'overworld' ? 'nether' : 'overworld';
  const destinationPoint = solution ? (destination === 'nether' ? solution.nether : solution.overworld) : null;
  const outsideBorder =
    solution != null &&
    (outsideWorldBorder('overworld', solution.overworld) || outsideWorldBorder('nether', solution.nether));
  const hasFraction =
    solution != null &&
    (Math.abs(solution.exactDestination.x - Math.trunc(solution.exactDestination.x)) > 1e-9 ||
      Math.abs(solution.exactDestination.z - Math.trunc(solution.exactDestination.z)) > 1e-9);

  const copyCoordinates = async () => {
    if (!solution) return;
    if (copyTimer.current) clearTimeout(copyTimer.current);
    try {
      await navigator.clipboard.writeText(copySummary(solution));
      setCopyState('Copied both portal positions.');
    } catch {
      setCopyState('Could not copy to the clipboard. Select the coordinates and copy them by hand.');
    }
    copyTimer.current = setTimeout(() => setCopyState(''), 3000);
  };

  return (
    <div className="page portal-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Nether Portal Calculator</h1>
          <p className="page-desc">
            Convert coordinates between the Overworld and the Nether, pick the right block for each portal, and see the area
            the game searches for an existing portal.
          </p>
        </div>
        <div className="spacer" />
        <Badge tone="accent">8 : 1</Badge>
      </div>

      <div className="grid cols-2 portal-grid" style={{ alignItems: 'start' }}>
        <div className="grid" style={{ gap: 12 }}>
          <Panel title="Portals to build" actions={<Badge>whole blocks</Badge>}>
            <div className="portal-cards">
              <section className="portal-card overworld">
                <header>
                  <div>
                    <div className="portal-card-title">Overworld</div>
                    <div className="tiny faint">Full scale</div>
                  </div>
                  <div className="spacer" />
                  {solution && <span className="portal-card-coords mono">{coordinatePair(solution.overworld)}</span>}
                </header>
                <div className="grid cols-2" style={{ gap: 10 }}>
                  <Field label="X">
                    <TextInput
                      value={overworld.x}
                      onChange={(value) => edit('overworld', 'x', value)}
                      placeholder="137"
                      mono
                      invalid={invalidCoordinate(overworld.x)}
                    />
                  </Field>
                  <Field label="Z">
                    <TextInput
                      value={overworld.z}
                      onChange={(value) => edit('overworld', 'z', value)}
                      placeholder="-42"
                      mono
                      invalid={invalidCoordinate(overworld.z)}
                    />
                  </Field>
                </div>
              </section>

              <div className="portal-arrow" aria-hidden="true">
                <span>{from === 'overworld' ? '÷ 8' : '× 8'}</span>
                <div className="portal-arrow-line" />
                <span className="tiny faint">both X and Z</span>
              </div>

              <section className="portal-card nether">
                <header>
                  <div>
                    <div className="portal-card-title">Nether</div>
                    <div className="tiny faint">1 block = 8 Overworld blocks</div>
                  </div>
                  <div className="spacer" />
                  {solution && <span className="portal-card-coords mono">{coordinatePair(solution.nether)}</span>}
                </header>
                <div className="grid cols-2" style={{ gap: 10 }}>
                  <Field label="X">
                    <TextInput
                      value={nether.x}
                      onChange={(value) => edit('nether', 'x', value)}
                      placeholder="17"
                      mono
                      invalid={invalidCoordinate(nether.x)}
                    />
                  </Field>
                  <Field label="Z">
                    <TextInput
                      value={nether.z}
                      onChange={(value) => edit('nether', 'z', value)}
                      placeholder="-5"
                      mono
                      invalid={invalidCoordinate(nether.z)}
                    />
                  </Field>
                </div>
              </section>
            </div>

            <div className="hint" style={{ marginTop: 10 }}>
              Type in either card. Each axis is converted on its own, so you can move X without changing Z. Negative and
              zero coordinates are supported.
            </div>
            {(!solution || invalidCoordinate(source.x) || invalidCoordinate(source.z)) && (
              <div className="portal-warning" role="status">
                Enter a number for both X and Z to see the linked portal positions.
              </div>
            )}
          </Panel>

          <Panel title="Link visualisation" actions={<Badge>schematic</Badge>}>
            <PortalDiagram solution={solution} />
            <div className="hint">
              Both panels use the same physical scale: the Nether panel spans 320 blocks and the Overworld panel spans
              2560. The dashed square is the 257 × 257 block search area on the destination side.
            </div>
          </Panel>
        </div>

        <div className="grid" style={{ gap: 12 }}>
          <Panel
            title="Recommended portal"
            actions={<Badge tone={outsideBorder ? 'warn' : 'accent'}>{outsideBorder ? 'out of range' : 'ready'}</Badge>}
          >
            {solution ? (
              <div className="grid" style={{ gap: 0 }}>
                <KeyValue k="Overworld portal" v={<span className="mono">{coordinatePair(solution.overworld)}</span>} />
                <KeyValue k="Nether portal" v={<span className="mono">{coordinatePair(solution.nether)}</span>} />
                <KeyValue
                  k={`Exact ${DIMENSION_LABEL[destination]}`}
                  v={
                    <span className="mono">
                      X {formatExact(solution.exactDestination.x)} · Z {formatExact(solution.exactDestination.z)}
                    </span>
                  }
                />
                {destinationPoint && (
                  <KeyValue
                    k={`Search area in the ${DIMENSION_LABEL[destination]}`}
                    v={
                      <span className="mono">
                        X {solution.search.minX} … {solution.search.maxX} · Z {solution.search.minZ} … {solution.search.maxZ}
                      </span>
                    }
                  />
                )}
                <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                  <Button variant="primary" icon="copy" onClick={() => void copyCoordinates()}>
                    Copy coordinates
                  </Button>
                  <span className="tiny faint" role="status">
                    {copyState}
                  </span>
                </div>
                {hasFraction && (
                  <div className="hint" style={{ marginTop: 10 }}>
                    The exact {DIMENSION_LABEL[destination].toLowerCase()} position has a fraction. Build the portal on block{' '}
                    {destinationPoint?.x}, {destinationPoint?.z}: a portal frame is three blocks wide, so the game rounds
                    down to that block and the frame covers the rest of the decimal position.
                  </div>
                )}
                {outsideBorder && (
                  <div className="portal-warning">
                    These coordinates are past the world border. The game will clamp the search or refuse to build a portal
                    there.
                  </div>
                )}
              </div>
            ) : (
              <div className="hint">Enter both coordinates to calculate a linked portal.</div>
            )}
          </Panel>

          <Panel title="How linking works">
            <div className="portal-help">
              <p>
                <strong>The Nether is eight times smaller.</strong> Overworld → Nether divides X and Z by 8. Nether → Overworld
                multiplies X and Z by 8. Y is never converted, because the game chooses a safe landing height for you.
              </p>
              <p>
                <strong>The game then searches.</strong> After conversion, Minecraft looks for an existing portal within 128
                blocks of the target block, a cube of {PORTAL_SEARCH_SIZE} × {PORTAL_SEARCH_SIZE} blocks on X and Z. The
                nearest working portal wins. If no portal is found, the game builds one near that point.
              </p>
              <p>
                <strong>Existing portals can take priority.</strong> A portal that already sits inside the search cube can
                capture the link even when your calculated spot looks more accurate. Space separate portal pairs more than
                128 Nether blocks apart (1024 Overworld blocks) to keep their links predictable.
              </p>
              <p>
                <strong>Rounding is deliberate.</strong> Portal positions are whole blocks. This page uses floor for both
                directions: for example Overworld X 137 becomes Nether X 17 (exact 17.125), and Overworld Z −340 becomes
                Nether Z −43 (exact −42.5). Floor keeps negative coordinates on the correct side of zero.
              </p>
              <p>
                <strong>Y and the Nether roof.</strong> Portals on the Nether roof (Y 128) still share the same X and Z link.
                A portal above the roof needs a safe path down, or the game may move the arrival point.
              </p>
              <p className="faint">
                Coordinates beyond ±29,999,984 (Overworld) or ±3,749,998 (Nether) are outside the buildable world.
              </p>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

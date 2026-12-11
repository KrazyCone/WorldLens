import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence against a blank window. Without a boundary, one error
 * during a render unmounts the whole React tree and leaves a black window with
 * nothing to click. The page cannot repair itself, but it can say what broke
 * and offer a reload.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('WorldLens interface error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0c0f13',
          color: '#e6edf3',
          font: '14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          padding: 24,
        }}
      >
        <div style={{ maxWidth: 560 }}>
          <h1 style={{ margin: '0 0 10px', fontSize: 20 }}>WorldLens hit an error</h1>
          <p style={{ margin: '0 0 12px', color: '#9aa7b4' }}>
            This screen failed to draw, so WorldLens stopped it instead of showing an empty window.
          </p>
          <pre
            style={{
              margin: '0 0 16px',
              padding: 10,
              borderRadius: 6,
              background: '#141b23',
              color: '#c7d3de',
              font: '12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: 220,
              overflow: 'auto',
            }}
          >
            {this.state.error.message}
          </pre>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '8px 14px',
              border: 0,
              borderRadius: 6,
              background: '#3b82f6',
              color: '#fff',
              font: 'inherit',
              cursor: 'pointer',
            }}
          >
            Reload WorldLens
          </button>
        </div>
      </div>
    );
  }
}

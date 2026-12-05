import { Component, type ReactNode } from 'react';
import { JOB_KEY } from './jobMarker';
import { PUZZLE_KEY } from './savedPuzzle';

/** stored keys that hold generated results; clearing them never touches your music sources or settings */
export const RESETTABLE_KEYS = [PUZZLE_KEY, JOB_KEY] as const;

/**
 * If the panel fails while drawing, say what failed and offer a way out, instead of a blank panel (F6: a user saw the side panel
 * stop rendering). "Clear the saved puzzle and reload" removes only the saved puzzle and job marker.
 */
export class PanelErrorBoundary extends Component<{ children: ReactNode; clear?: () => Promise<void> }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const clear = async () => {
      try {
        await this.props.clear?.();
      } finally {
        location.reload();
      }
    };
    return (
      <div className="app" role="alert" style={{ padding: 12 }}>
        <h2>Tunegrid hit an error while drawing the panel</h2>
        <p className="err note">{error.message || String(error)}</p>
        <p className="hint">Your music sources and settings are kept. If this keeps happening, clear the saved puzzle (the one shown when the panel opens) and reload.</p>
        <div className="row">
          <button className="primary" onClick={() => void clear()}>Clear the saved puzzle and reload</button>
          <button onClick={() => location.reload()}>Reload</button>
        </div>
        <p className="hint">To report it: right-click in this panel → Inspect → Console, and copy the red error.</p>
      </div>
    );
  }
}

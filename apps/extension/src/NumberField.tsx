import { useEffect, useState } from 'react';
import { commitNumber } from '@tunegrid/core';

// the rule itself is shared with the website's lobby (W6)
export { commitNumber };

/**
 * A number input that keeps what you type and clamps only when you leave it (or press Enter): typing "12" no longer becomes 4
 * after the "1" (E2). The allowed range is shown as the tooltip.
 */
export function NumberField({ value, min, max, fallback, onCommit }: { value: number; min: number; max: number; fallback: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = commitNumber(draft, min, max, fallback);
    setDraft(String(n));
    if (n !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      title={`${min}–${max}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

import { useState } from 'react';
import type { SimulateBallPayload } from '../api/types';

export interface AdminBarProps {
  onSimulate: (payload: SimulateBallPayload) => Promise<void>;
}

const PRESETS: Array<{ label: string; payload: SimulateBallPayload }> = [
  { label: 'Random ball', payload: {} },
  { label: '4 runs', payload: { runsOffBat: 4, extras: 0, extraType: 'NONE', isWicket: false } },
  { label: '6 runs', payload: { runsOffBat: 6, extras: 0, extraType: 'NONE', isWicket: false } },
  { label: 'Wide (+1)', payload: { runsOffBat: 0, extras: 1, extraType: 'WIDE', isWicket: false } },
  {
    label: 'Wicket',
    payload: {
      runsOffBat: 0,
      extras: 0,
      extraType: 'NONE',
      isWicket: true,
      wicketType: 'caught',
    },
  },
];

export function AdminBar({ onSimulate }: AdminBarProps) {
  const [busy, setBusy] = useState(false);

  async function trigger(payload: SimulateBallPayload) {
    setBusy(true);
    try {
      await onSimulate(payload);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-bar" aria-label="Admin match simulator controls">
      <span className="admin-label">Admin · Simulate</span>
      <div className="admin-actions">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void trigger(preset.payload)}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </section>
  );
}

import type { ReactNode } from 'react';
import { rangePosition } from '@/lib/ui/conclusion';

export interface RangeBarProps {
  value: number;
  low: number;
  high: number;
  format: (value: number) => string;
  /** Text before the low value. Default "30D low". */
  lowLabel?: ReactNode;
  /** Text before the high value. Default "high". */
  highLabel?: ReactNode;
  /** Accessible name of the bar. Default "Position in the 30-day range". */
  label?: string;
}

/** Where the current value sits between a period's low and high. Renders nothing for an empty range. */
export function RangeBar({
  value,
  low,
  high,
  format,
  lowLabel = '30D low',
  highLabel = 'high',
  label = 'Position in the 30-day range',
}: RangeBarProps) {
  const position = rangePosition(value, low, high);
  if (position === null) return null;
  const percent = Math.round(position * 1000) / 10;
  return (
    <div className="ui-range">
      <div
        className="ui-range-track"
        role="meter"
        aria-label={label}
        aria-valuemin={low}
        aria-valuemax={high}
        aria-valuenow={value}
        aria-valuetext={`${format(value)}, ${Math.round(position * 100)}% of the way from ${format(low)} to ${format(high)}`}
      >
        <span className="ui-range-marker" style={{ left: `${percent}%` }} />
      </div>
      <div className="ui-range-labels">
        <span>
          {lowLabel} <b>{format(low)}</b>
        </span>
        <span>
          {highLabel} <b>{format(high)}</b>
        </span>
      </div>
    </div>
  );
}

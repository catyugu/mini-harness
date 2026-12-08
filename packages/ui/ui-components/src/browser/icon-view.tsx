import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { iconShape } from './icons.ts';

export function Icon({ name = 'plugin' }: { name?: PluginIcon }) {
  const shape = iconShape(name);
  return (
    <svg
      viewBox={shape.viewBox}
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth={shape.strokeWidth}
      strokeLinecap={shape.dsh ? 'butt' : 'round'}
      strokeLinejoin={shape.dsh ? 'miter' : 'round'}
      aria-hidden="true"
    >
      <path
        d={shape.path}
        vectorEffect={shape.dsh ? 'non-scaling-stroke' : undefined}
        fill={shape.filled ? 'currentColor' : undefined}
        stroke={shape.filled ? 'none' : undefined}
      />
    </svg>
  );
}

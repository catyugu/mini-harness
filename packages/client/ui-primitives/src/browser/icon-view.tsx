import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { iconGeometry } from './icons.ts';

export function Icon({ name = 'plugin', className }: { name?: PluginIcon; className?: string }) {
  const value = iconGeometry(name);
  return (
    <svg
      className={className}
      viewBox={value.viewBox}
      width={18}
      height={18}
      fill="none"
      stroke="currentColor"
      strokeWidth={value.width}
      strokeLinecap={value.cap}
      strokeLinejoin={value.join}
      aria-hidden="true"
    >
      <path
        d={value.path}
        vectorEffect={value.fixedStroke ? 'non-scaling-stroke' : undefined}
        fill={value.filled ? 'currentColor' : undefined}
        stroke={value.filled ? 'none' : undefined}
      />
    </svg>
  );
}

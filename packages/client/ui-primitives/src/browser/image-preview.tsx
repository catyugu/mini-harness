import { useState } from 'react';
import css from './image-preview.module.css';

type ImagePreviewProps = {
  src: string;
  alt: string;
  loadingLabel: string;
  failedLabel: string;
  className?: string | undefined;
};

/** Passive image decoding and status; fetching and activation belong to its owner. */
export function ImagePreview(props: ImagePreviewProps) {
  return <Preview key={props.src} {...props} />;
}

function Preview({ src, alt, loadingLabel, failedLabel, className }: ImagePreviewProps) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  return (
    <span className={[css.frame, className].filter(Boolean).join(' ')}>
      {state !== 'failed' && (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={css.image}
          data-ready={state === 'ready' || undefined}
          onLoad={() => setState('ready')}
          onError={() => setState('failed')}
        />
      )}
      {state !== 'ready' && (
        <span className={css.status} role="status">
          {state === 'loading' ? loadingLabel : failedLabel}
        </span>
      )}
    </span>
  );
}

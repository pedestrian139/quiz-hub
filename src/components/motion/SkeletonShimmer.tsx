import type { ReactNode } from 'react';
import './phase7d.css';

export type SkeletonVariant = 'question' | 'ai-explain' | 'compact';

export interface SkeletonShimmerProps {
  variant?: SkeletonVariant;
  label?: string;
  className?: string;
}

export function SkeletonShimmer({
  variant = 'question',
  label = '正在加载内容…',
  className = '',
}: SkeletonShimmerProps) {
  return (
    <div
      className={`phase7d-skel-stack${className ? ` ${className}` : ''}`}
      data-testid="skeleton-shimmer"
      data-variant={variant}
      role="status"
      aria-live="polite"
    >
      <span className="phase7d-sr-only">{label}</span>
      {variant === 'question' && (
        <>
          <div className="phase7d-skel-bar phase7d-skel-meta" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-lg" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-md" aria-hidden="true" />
          <div className="phase7d-skel-row" aria-hidden="true" />
          <div className="phase7d-skel-row" aria-hidden="true" />
          <div className="phase7d-skel-row" aria-hidden="true" />
          <div className="phase7d-skel-row" aria-hidden="true" />
        </>
      )}
      {variant === 'ai-explain' && (
        <>
          <div className="phase7d-skel-bar phase7d-skel-meta" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-lg" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-md" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-sm" aria-hidden="true" />
        </>
      )}
      {variant === 'compact' && (
        <>
          <div className="phase7d-skel-bar phase7d-skel-line-lg" aria-hidden="true" />
          <div className="phase7d-skel-bar phase7d-skel-line-sm" aria-hidden="true" />
        </>
      )}
    </div>
  );
}

export interface SkeletonCrossfadeProps {
  loading: boolean;
  variant?: SkeletonVariant;
  label?: string;
  className?: string;
  children: ReactNode;
}

export function SkeletonCrossfade({
  loading,
  variant = 'ai-explain',
  label,
  className = '',
  children,
}: SkeletonCrossfadeProps) {
  return (
    <div
      className={`phase7d-skel-crossfade${className ? ` ${className}` : ''}`}
      data-testid="skeleton-crossfade"
      data-loading={loading ? 'true' : 'false'}
    >
      <div className="phase7d-skel-content" aria-hidden={loading ? 'true' : undefined}>
        {children}
      </div>
      <div className="phase7d-skel-layer" aria-hidden={!loading ? 'true' : undefined}>
        {loading && <SkeletonShimmer variant={variant} label={label} />}
      </div>
    </div>
  );
}

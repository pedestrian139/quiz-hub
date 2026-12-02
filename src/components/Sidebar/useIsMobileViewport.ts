import { useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 767px)';

function getSafeMediaQueryList(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  try {
    const mql = window.matchMedia(MOBILE_QUERY);
    if (!mql || (mql.media && !mql.media.includes('max-width'))) {
      return null;
    }
    return mql;
  } catch {
    return null;
  }
}

export function readIsMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const mql = getSafeMediaQueryList();
  if (mql) {
    return Boolean(mql.matches);
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 767;
}

/**
 * Tracks whether the viewport is below the 768px breakpoint (`max-width: 767px`).
 * Safely guards against partial or unrelated `window.matchMedia` mocks in tests.
 */
export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(readIsMobileViewport);

  useEffect(() => {
    const update = () => {
      setIsMobile(readIsMobileViewport());
    };
    update();

    const mql = getSafeMediaQueryList();
    if (mql && typeof mql.addEventListener === 'function') {
      const handleChange = () => update();
      mql.addEventListener('change', handleChange);
      return () => {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', handleChange);
        }
      };
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    return undefined;
  }, []);

  return isMobile;
}

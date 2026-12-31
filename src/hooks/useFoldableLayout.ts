import { useEffect, useState } from 'react';

export interface FoldableLayoutState {
  width: number;
  height: number;
  /** True on Galaxy Z Fold 6 unfolded inner screen (>= 700px), tablets, and desktop */
  isExpanded: boolean;
  /** True when screen aspect ratio is close to square (classic Z Fold inner display ~0.85-1.25) */
  isFoldUnfoldedAspect: boolean;
}

function readLayout(): FoldableLayoutState {
  const width = typeof window !== 'undefined' ? window.innerWidth : 390;
  const height = typeof window !== 'undefined' ? window.innerHeight : 844;
  const ratio = width / Math.max(1, height);
  return {
    width,
    height,
    isExpanded: width >= 700,
    isFoldUnfoldedAspect: width >= 680 && ratio >= 0.72 && ratio <= 1.35,
  };
}

export function useFoldableLayout(): FoldableLayoutState {
  const [state, setState] = useState<FoldableLayoutState>(readLayout);

  useEffect(() => {
    const onResize = () => setState(readLayout());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  return state;
}

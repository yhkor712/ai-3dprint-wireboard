import { useCallback, useRef, useState } from "react";

type State<T> = { past: T[]; now: T; future: T[] };

/** 复原 / 重做。拖动时用 preview 连续更新，放开时 commit 只记一步。 */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState<State<T>>({ past: [], now: initial, future: [] });
  const base = useRef<T | undefined>(undefined);
  const latest = useRef(state);
  const set = useCallback((next: State<T>) => { latest.current = next; setState(next); }, []);
  const push = useCallback((from: T, now: T) =>
    set({ past: [...latest.current.past.slice(-199), from], now, future: [] }), [set]);
  return {
    project: state.now,
    current: () => latest.current.now,
    dragBase: () => (base.current ??= latest.current.now),
    dragging: () => base.current !== undefined,
    preview: (p: T) => set({ ...latest.current, now: p }),
    commit: () => {
      const from = base.current;
      base.current = undefined;
      if (from && from !== latest.current.now) push(from, latest.current.now);
    },
    apply: (p: T) => { if (p !== latest.current.now) push(latest.current.now, p); },
    reset: (p: T) => { base.current = undefined; set({ past: [], now: p, future: [] }); },
    undo: () => {
      const { past, now, future } = latest.current;
      if (past.length) set({ past: past.slice(0, -1), now: past.at(-1)!, future: [now, ...future] });
    },
    redo: () => {
      const { past, now, future } = latest.current;
      if (future.length) set({ past: [...past, now], now: future[0], future: future.slice(1) });
    },
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}

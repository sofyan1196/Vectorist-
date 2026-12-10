import { useCallback, useState } from 'react';

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export function createHistoryState<T>(initial: T): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
  };
}

export function pushHistoryState<T>(
  state: HistoryState<T>,
  next: T,
  maxEntries = 50
): HistoryState<T> {
  if (Object.is(state.present, next)) return state;
  const past = [...state.past, state.present];
  if (past.length > maxEntries) {
    past.splice(0, past.length - maxEntries);
  }
  return {
    past,
    present: next,
    future: [],
  };
}

export function replacePresentState<T>(
  state: HistoryState<T>,
  next: T
): HistoryState<T> {
  return {
    ...state,
    present: next,
  };
}

export function pushCheckpointState<T>(
  state: HistoryState<T>,
  baseline: T,
  maxEntries = 50
): HistoryState<T> {
  if (Object.is(baseline, state.present)) return state;
  const past = [...state.past, baseline];
  if (past.length > maxEntries) {
    past.splice(0, past.length - maxEntries);
  }
  return {
    past,
    present: state.present,
    future: [],
  };
}

export function undoHistoryState<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistoryState<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
  };
}

export function useEditorHistory<T>(initial: T, maxEntries = 50) {
  const [state, setState] = useState<HistoryState<T>>(() =>
    createHistoryState(initial)
  );

  const commit = useCallback(
    (updater: T | ((prev: T) => T)) => {
      setState((prev) => {
        const nextVal =
          typeof updater === 'function'
            ? (updater as (p: T) => T)(prev.present)
            : updater;
        return pushHistoryState(prev, nextVal, maxEntries);
      });
    },
    [maxEntries]
  );

  const commitFromBaseline = useCallback(
    (baseline: T) => {
      setState((prev) => pushCheckpointState(prev, baseline, maxEntries));
    },
    [maxEntries]
  );

  const replacePresent = useCallback((updater: T | ((prev: T) => T)) => {
    setState((prev) => {
      const nextVal =
        typeof updater === 'function'
          ? (updater as (p: T) => T)(prev.present)
          : updater;
      return replacePresentState(prev, nextVal);
    });
  }, []);

  const undo = useCallback(() => {
    setState((prev) => undoHistoryState(prev));
  }, []);

  const redo = useCallback(() => {
    setState((prev) => redoHistoryState(prev));
  }, []);

  const reset = useCallback((nextInitial: T) => {
    setState(createHistoryState(nextInitial));
  }, []);

  return {
    present: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    historyDepth: state.past.length,
    futureDepth: state.future.length,
    commit,
    commitFromBaseline,
    replacePresent,
    undo,
    redo,
    reset,
  };
}

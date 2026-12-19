export type AnchorMode = "select" | "deselect";

export interface SelectionState {
  selected: Set<string>;
  /** Fixed starting row of the active Shift-range operation. */
  anchorKey: string | null;
  /** Most recently focused / cursor row (moves with arrows and clicks). */
  focusKey: string | null;
  /** Whether extending from anchorKey selects or deselects rows. */
  anchorMode: AnchorMode;
  /** Snapshot of `selected` taken when `anchorKey` was set (before Shift extensions). */
  baseSelected: Set<string>;
}

export function createSelectionState(): SelectionState {
  return {
    selected: new Set(),
    anchorKey: null,
    focusKey: null,
    anchorMode: "select",
    baseSelected: new Set(),
  };
}

/**
 * Toggle a single item without Shift. Establishes it as the new range anchor
 * and snapshots the resulting selection as `baseSelected` so subsequent
 * Shift-range operations can cleanly expand, shrink, or flip around the anchor
 * without losing earlier disjoint selections.
 */
export function toggleSingleSelection(
  state: SelectionState,
  key: string
): SelectionState {
  const nextSelected = new Set(state.selected);
  let anchorMode: AnchorMode;
  if (nextSelected.has(key)) {
    nextSelected.delete(key);
    anchorMode = "deselect";
  } else {
    nextSelected.add(key);
    anchorMode = "select";
  }
  return {
    selected: nextSelected,
    anchorKey: key,
    focusKey: key,
    anchorMode,
    baseSelected: new Set(nextSelected),
  };
}

/**
 * Extend, shrink, or flip a range from `state.anchorKey` (or `fallbackAnchorKey`)
 * to `targetKey` along `orderedKeys`.
 *
 * Follows OS / Gmail / Linear best practices:
 * - Keeps `anchorKey` fixed so consecutive Shift+Clicks or Shift+Arrows adjust
 *   the active range cleanly rather than leaving stale rows selected.
 * - Preserves disjoint selections captured in `baseSelected`.
 * - Applies `anchorMode` ("select" or "deselect") across `[anchor..target]`.
 */
export function selectRangeTo(
  state: SelectionState,
  targetKey: string,
  orderedKeys: string[],
  fallbackAnchorKey?: string | null
): SelectionState {
  const targetIdx = orderedKeys.indexOf(targetKey);
  if (targetIdx === -1) return state;

  let anchorKey = state.anchorKey;
  let anchorMode = state.anchorMode;
  let baseSelected = state.baseSelected;

  const anchorIdx = anchorKey ? orderedKeys.indexOf(anchorKey) : -1;
  if (anchorIdx === -1) {
    // No valid anchor in current list: try fallback (e.g. focused/peeking row)
    const fbIdx =
      fallbackAnchorKey && orderedKeys.indexOf(fallbackAnchorKey) !== -1
        ? orderedKeys.indexOf(fallbackAnchorKey)
        : -1;
    if (fbIdx === -1) {
      return toggleSingleSelection(state, targetKey);
    }
    anchorKey = fallbackAnchorKey!;
    anchorMode = "select";
    baseSelected = new Set(state.selected);
  }

  const resolvedAnchorIdx = orderedKeys.indexOf(anchorKey!);
  const [lo, hi] =
    resolvedAnchorIdx <= targetIdx
      ? [resolvedAnchorIdx, targetIdx]
      : [targetIdx, resolvedAnchorIdx];

  const nextSelected = new Set(baseSelected);
  for (let i = lo; i <= hi; i++) {
    if (anchorMode === "select") {
      nextSelected.add(orderedKeys[i]);
    } else {
      nextSelected.delete(orderedKeys[i]);
    }
  }

  return {
    selected: nextSelected,
    anchorKey,
    focusKey: targetKey,
    anchorMode,
    baseSelected,
  };
}

/**
 * Move keyboard cursor up or down in `orderedKeys`.
 * When `shiftKey` is true, extends/adjusts the selection range from `anchorKey`.
 */
export function moveSelectionCursor(
  state: SelectionState,
  direction: "up" | "down",
  shiftKey: boolean,
  orderedKeys: string[],
  fallbackFocusKey?: string | null
): SelectionState {
  if (orderedKeys.length === 0) return state;

  const currentKey =
    (state.focusKey && orderedKeys.includes(state.focusKey)
      ? state.focusKey
      : null) ??
    (fallbackFocusKey && orderedKeys.includes(fallbackFocusKey)
      ? fallbackFocusKey
      : null);

  const curIdx = currentKey ? orderedKeys.indexOf(currentKey) : -1;

  let nextIdx: number;
  if (curIdx === -1) {
    nextIdx = direction === "down" ? 0 : orderedKeys.length - 1;
  } else {
    nextIdx =
      direction === "down"
        ? Math.min(orderedKeys.length - 1, curIdx + 1)
        : Math.max(0, curIdx - 1);
  }

  const nextKey = orderedKeys[nextIdx];

  if (!shiftKey) {
    return {
      ...state,
      focusKey: nextKey,
    };
  }

  // Starting a Shift+Arrow selection when no anchor is active uses current cursor (or nextKey)
  const effectiveAnchor =
    state.anchorKey && orderedKeys.includes(state.anchorKey)
      ? state.anchorKey
      : currentKey ?? nextKey;

  const prepared: SelectionState =
    state.anchorKey && orderedKeys.includes(state.anchorKey)
      ? state
      : {
          ...state,
          anchorKey: effectiveAnchor,
          anchorMode: "select",
          baseSelected: new Set(state.selected),
        };

  return selectRangeTo(prepared, nextKey, orderedKeys, effectiveAnchor);
}

/**
 * Compute keys currently inside a Shift+Hover preview range so the UI can
 * visually preview which rows will be affected before clicking.
 */
export function getPreviewRangeKeys(
  anchorKey: string | null,
  hoverKey: string | null,
  orderedKeys: string[]
): Set<string> {
  if (!anchorKey || !hoverKey) return new Set();
  const a = orderedKeys.indexOf(anchorKey);
  const b = orderedKeys.indexOf(hoverKey);
  if (a === -1 || b === -1) return new Set();
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out = new Set<string>();
  for (let i = lo; i <= hi; i++) {
    out.add(orderedKeys[i]);
  }
  return out;
}

export function selectAllKeys(
  state: SelectionState,
  orderedKeys: string[]
): SelectionState {
  const nextSelected = new Set(orderedKeys);
  return {
    ...state,
    selected: nextSelected,
    anchorKey: orderedKeys[0] ?? null,
    anchorMode: "select",
    baseSelected: new Set(nextSelected),
  };
}

/**
 * Adds all currently visible `orderedKeys` to the selection while preserving
 * any selections held in other tabs or filters.
 */
export function selectKeysInView(
  state: SelectionState,
  orderedKeys: string[]
): SelectionState {
  const nextSelected = new Set(state.selected);
  for (const k of orderedKeys) nextSelected.add(k);
  return {
    ...state,
    selected: nextSelected,
    anchorKey: orderedKeys[0] ?? state.anchorKey,
    anchorMode: "select",
    baseSelected: new Set(nextSelected),
  };
}

/**
 * Removes only currently visible `orderedKeys` from the selection while
 * preserving selections held in other tabs or filters.
 */
export function deselectKeysInView(
  state: SelectionState,
  orderedKeys: string[]
): SelectionState {
  const nextSelected = new Set(state.selected);
  for (const k of orderedKeys) nextSelected.delete(k);
  const anchorStillValid =
    state.anchorKey !== null && nextSelected.has(state.anchorKey);
  return {
    ...state,
    selected: nextSelected,
    anchorKey: anchorStillValid ? state.anchorKey : null,
    anchorMode: "deselect",
    baseSelected: new Set(nextSelected),
  };
}

export function clearSelectionState(state: SelectionState): SelectionState {
  return {
    selected: new Set(),
    anchorKey: null,
    focusKey: state.focusKey,
    anchorMode: "select",
    baseSelected: new Set(),
  };
}

export function invertSelectionKeys(
  state: SelectionState,
  orderedKeys: string[]
): SelectionState {
  const nextSelected = new Set(state.selected);
  for (const k of orderedKeys) {
    if (nextSelected.has(k)) nextSelected.delete(k);
    else nextSelected.add(k);
  }
  return {
    ...state,
    selected: nextSelected,
    anchorKey: null,
    anchorMode: "select",
    baseSelected: new Set(nextSelected),
  };
}

export function pruneSelectionState(
  state: SelectionState,
  validKeys: Set<string>
): SelectionState {
  const nextSelected = new Set<string>();
  for (const k of state.selected) {
    if (validKeys.has(k)) nextSelected.add(k);
  }
  const nextBase = new Set<string>();
  for (const k of state.baseSelected) {
    if (validKeys.has(k)) nextBase.add(k);
  }
  return {
    selected: nextSelected,
    anchorKey:
      state.anchorKey && validKeys.has(state.anchorKey) ? state.anchorKey : null,
    focusKey:
      state.focusKey && validKeys.has(state.focusKey) ? state.focusKey : null,
    anchorMode: state.anchorMode,
    baseSelected: nextBase,
  };
}

import { describe, expect, it } from "vitest";
import {
  clearSelectionState,
  createSelectionState,
  deselectKeysInView,
  getPreviewRangeKeys,
  moveSelectionCursor,
  selectKeysInView,
  selectRangeTo,
  toggleSingleSelection,
} from "../src/shared/selection.js";

const KEYS = ["a", "b", "c", "d", "e", "f", "g", "h"];

describe("Range selection state machine (Shift+Click & Shift+Arrow)", () => {
  it("selects a forward range, shrinks it, and flips it above the anchor without moving anchor", () => {
    let st = createSelectionState();
    st = toggleSingleSelection(st, "c");
    expect(Array.from(st.selected)).toEqual(["c"]);
    expect(st.anchorKey).toBe("c");

    // Shift+Click f -> c..f
    st = selectRangeTo(st, "f", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["c", "d", "e", "f"]);
    expect(st.anchorKey).toBe("c");

    // Shift+Click d -> shrinks cleanly to c..d
    st = selectRangeTo(st, "d", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["c", "d"]);
    expect(st.anchorKey).toBe("c");

    // Shift+Click a -> flips above anchor cleanly to a..c
    st = selectRangeTo(st, "a", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["a", "b", "c"]);
    expect(st.anchorKey).toBe("c");
  });

  it("preserves prior disjoint selections when starting a new Shift range", () => {
    let st = createSelectionState();
    st = toggleSingleSelection(st, "a");
    st = selectRangeTo(st, "b", KEYS); // {a, b}

    // Start new anchor at e
    st = toggleSingleSelection(st, "e"); // {a, b, e}
    st = selectRangeTo(st, "g", KEYS); // {a, b, e, f, g}
    expect(Array.from(st.selected).sort()).toEqual(["a", "b", "e", "f", "g"]);

    // Adjust second range down to f -> keeps {a, b} intact!
    st = selectRangeTo(st, "f", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["a", "b", "e", "f"]);
  });

  it("supports range deselection when anchor was unchecked", () => {
    let st = createSelectionState();
    st = toggleSingleSelection(st, "a");
    st = selectRangeTo(st, "f", KEYS); // a..f selected

    // Uncheck c -> anchorMode becomes "deselect"
    st = toggleSingleSelection(st, "c");
    expect(st.anchorMode).toBe("deselect");

    // Shift+Click e -> unchecks c..e, leaving a, b, f
    st = selectRangeTo(st, "e", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["a", "b", "f"]);

    // Adjust deselect range back to d -> e is restored!
    st = selectRangeTo(st, "d", KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["a", "b", "e", "f"]);
  });

  it("extends and shrinks selection via Shift+ArrowDown and Shift+ArrowUp", () => {
    let st = createSelectionState();
    // Move cursor to b (no shift)
    st = moveSelectionCursor(st, "down", false, KEYS); // a
    st = moveSelectionCursor(st, "down", false, KEYS); // b
    expect(st.focusKey).toBe("b");
    expect(st.selected.size).toBe(0);

    // Shift+ArrowDown twice -> selects b..d
    st = moveSelectionCursor(st, "down", true, KEYS); // b..c
    expect(Array.from(st.selected).sort()).toEqual(["b", "c"]);
    st = moveSelectionCursor(st, "down", true, KEYS); // b..d
    expect(Array.from(st.selected).sort()).toEqual(["b", "c", "d"]);

    // Shift+ArrowUp once -> shrinks back to b..c
    st = moveSelectionCursor(st, "up", true, KEYS);
    expect(Array.from(st.selected).sort()).toEqual(["b", "c"]);
    expect(st.focusKey).toBe("c");
  });

  it("falls back to peeking/focused row when Shift+Clicking with no prior checkbox anchor", () => {
    let st = createSelectionState();
    st = selectRangeTo(st, "e", KEYS, "b");
    expect(Array.from(st.selected).sort()).toEqual(["b", "c", "d", "e"]);
  });

  it("computes hover preview ranges accurately and clears cleanly", () => {
    expect(Array.from(getPreviewRangeKeys("c", "e", KEYS)).sort()).toEqual([
      "c",
      "d",
      "e",
    ]);
    expect(Array.from(getPreviewRangeKeys("e", "c", KEYS)).sort()).toEqual([
      "c",
      "d",
      "e",
    ]);
    expect(getPreviewRangeKeys(null, "c", KEYS).size).toBe(0);

    let st = toggleSingleSelection(createSelectionState(), "b");
    st = clearSelectionState(st);
    expect(st.selected.size).toBe(0);
    expect(st.anchorKey).toBeNull();
    expect(st.focusKey).toBe("b");
  });

  it("selectKeysInView and deselectKeysInView preserve selections from other agent tabs/filters", () => {
    // Select two sessions from Claude Code tab
    let st = toggleSingleSelection(createSelectionState(), "claude-jsonl:cc1");
    st = toggleSingleSelection(st, "claude-jsonl:cc2");

    // Switch to Codex tab (visible keys: cx1, cx2) and click "Select all visible"
    const codexView = ["codex-sqlite:cx1", "codex-sqlite:cx2"];
    st = selectKeysInView(st, codexView);
    expect(Array.from(st.selected).sort()).toEqual([
      "claude-jsonl:cc1",
      "claude-jsonl:cc2",
      "codex-sqlite:cx1",
      "codex-sqlite:cx2",
    ]);

    // Click "Unselect visible" in Codex tab -> Claude Code selections MUST survive!
    st = deselectKeysInView(st, codexView);
    expect(Array.from(st.selected).sort()).toEqual([
      "claude-jsonl:cc1",
      "claude-jsonl:cc2",
    ]);
  });
});

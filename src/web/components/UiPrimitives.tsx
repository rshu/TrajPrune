import { useEffect, useRef, useState } from "react";
import { Check, HelpCircle, Keyboard, Minus, X } from "lucide-react";

export function CheckboxBox({
  state,
  tone = "rose",
}: {
  state: "unchecked" | "checked" | "indeterminate";
  tone?: "rose" | "amber";
}) {
  const checkedCls =
    tone === "amber"
      ? "border-amber-500 bg-amber-500 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-zinc-950"
      : "border-rose-600 bg-rose-600 text-white dark:border-rose-500 dark:bg-rose-500 dark:text-white";
  return (
    <span
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition ${
        state === "unchecked"
          ? "border-zinc-300 bg-white group-hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:group-hover:border-zinc-500"
          : checkedCls
      }`}
    >
      {state === "checked" && <Check className="h-3 w-3" strokeWidth={2.75} />}
      {state === "indeterminate" && (
        <Minus className="h-3 w-3" strokeWidth={2.75} />
      )}
    </span>
  );
}

/**
 * Lightweight inline `?` explainer popover (NN/g #10 Help & Documentation).
 * Works cleanly on click or hover/focus without cluttering the interface.
 */
export function HelpTip({
  label,
  text,
  align = "left",
}: {
  label?: string;
  text: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span
      ref={ref}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label ?? "More info"}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-400 transition hover:bg-zinc-200/70 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className={`animate-occ-fade absolute bottom-full z-50 mb-1.5 w-64 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-left text-[11.5px] font-normal leading-relaxed text-zinc-700 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {text}
        </span>
      )}
    </span>
  );
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; desc: string }>;
}> = [
  {
    title: "Navigation & Triage",
    items: [
      { keys: ["↑", "↓"], desc: "Move row focus (updates open Peek)" },
      { keys: ["j", "k"], desc: "Fast triage down / up through sessions" },
      { keys: ["Enter"], desc: "Open or focus Session Peek drawer" },
      { keys: ["[" , "]"], desc: "Cycle previous / next detected agent" },
      { keys: ["p"], desc: "Toggle Sessions vs Clean by Project view" },
    ],
  },
  {
    title: "Selection & Cleanup",
    items: [
      { keys: ["Space"], desc: "Toggle selection on focused row" },
      { keys: ["x"], desc: "Toggle selection & advance to next row" },
      { keys: ["Shift", "Click / ↑↓"], desc: "Select or unselect a range of rows" },
      { keys: ["⌘/Ctrl", "A"], desc: "Select all matching sessions" },
      { keys: ["⌘/Ctrl", "⌫"], desc: "Open cleanup dialog for selected rows" },
    ],
  },
  {
    title: "Global Controls",
    items: [
      { keys: ["/"], desc: "Focus session search bar" },
      { keys: ["m"], desc: "Open Storage Maintenance & Backups" },
      { keys: ["?"], desc: "Open or close this shortcuts guide" },
      { keys: ["Esc"], desc: "Close drawer / modal, or clear selection" },
    ],
  },
];

export function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="animate-occ-fade fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs dark:bg-black/70"
    >
      <div className="animate-occ-modal w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
              <Keyboard className="h-4 w-4" />
            </span>
            <div>
              <h3
                id="shortcuts-modal-title"
                className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
              >
                Keyboard Shortcuts
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Triage, inspect, and prune trajectories without leaving the keyboard
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts guide"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-xs">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                {group.title}
              </div>
              <div className="divide-y divide-zinc-200/70 rounded-xl border border-zinc-200/90 bg-zinc-50/70 dark:divide-zinc-800/70 dark:border-zinc-800 dark:bg-zinc-950/50">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between gap-4 px-3 py-2"
                  >
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {item.desc}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-zinc-700 shadow-2xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-zinc-300 bg-white px-3.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

import { useEffect } from "react";
import { isEditableTarget } from "@/lib/utils";
import { copySelection, duplicateSelection, pasteClipboard, removeSelection, saveToFile } from "./actions";
import { redo, undo, useEditor } from "./editor";

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "s") {
        e.preventDefault();
        void saveToFile(e.shiftKey);
        return;
      }
      if (isEditableTarget(e.target) || s.dialog || s.quickAdd || e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const workspace = target?.closest('[data-testid="canvas"]');
      const onControl = target?.closest('button, a, [role="button"]:not(.react-flow__node)');
      if ((e.key === "Enter" || e.key === "F2") && !mod && s.selection && !onControl && (workspace || target === document.body)) {
        e.preventDefault();
        s.setUi({ rightOpen: true });
      } else if (e.key === "Escape") {
        if (s.rightOpen) s.setUi({ rightOpen: false });
        else {
          s.select(null);
          s.setUi({ focusId: null });
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeSelection();
      } else if (mod && key === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        redo();
      } else if (mod && key === "d") {
        e.preventDefault();
        duplicateSelection();
      } else if (mod && key === "k") {
        e.preventDefault();
        s.setUi({ dialog: { name: "design" } });
      } else if (mod && key === "c" && (s.selection?.kind === "node" || s.selectedNodes.length)) {
        e.preventDefault();
        copySelection();
      } else if (mod && key === "v" && s.clipboard) {
        e.preventDefault();
        pasteClipboard();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

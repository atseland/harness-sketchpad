import { useEffect, useState } from "react";
import { toast } from "sonner";
import { materialize, requestFit, useEditor } from "./editor";
import { beginSession, loadActiveProject, onExternalChange, persist } from "./persistence";

const MESSAGES = {
  saved: "Saved locally",
  unchanged: "Saved locally",
  conflict: "Storage conflict — export or save as copy",
  unavailable: "Browser storage unavailable — export JSON",
} as const;

/** Restore the last project on startup, then save every change (debounced) to IndexedDB. */
export function useAutosave(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await loadActiveProject();
        if (stored && !cancelled) useEditor.getState().replaceProject(stored);
      } catch (e) {
        console.warn("Project restoration blocked", e);
        toast.error("The stored project could not be loaded; it is kept unchanged. Starting a new project.");
      }
      await beginSession(useEditor.getState().project.projectId);
      if (!cancelled) {
        setReady(true);
        requestFit();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let warned = false;
    const save = async () => {
      const result = await persist(materialize(useEditor.getState()));
      useEditor.getState().setUi({ saveStatus: MESSAGES[result] });
      if (result === "conflict" && !warned) {
        warned = true;
        toast.warning("Another tab changed this project. Export or Save as copy.");
      }
    };
    void save();
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.project === prev.project && s.views === prev.views) return;
      if (s.project.projectId !== prev.project.projectId) warned = false;
      clearTimeout(timer);
      timer = setTimeout(save, 350);
    });
    const off = onExternalChange(() => useEditor.getState().setUi({ saveStatus: "Another tab changed this project — save as copy" }));
    return () => {
      clearTimeout(timer);
      unsubscribe();
      off();
    };
  }, [ready]);

  return ready;
}

import { type Issue, validateArchitecture } from "@harness/core";
import { useMemo } from "react";
import { useStore } from "zustand";
import { useEditor } from "./editor";

/** Validation issues for the whole project in the current validation mode. */
export function useIssues(): Issue[] {
  const project = useEditor((s) => s.project);
  const mode = useEditor((s) => s.validationMode);
  return useMemo(() => validateArchitecture(project, mode), [project, mode]);
}

export function useHistory() {
  const canUndo = useStore(useEditor.temporal, (s) => s.pastStates.length > 0);
  const canRedo = useStore(useEditor.temporal, (s) => s.futureStates.length > 0);
  return { canUndo, canRedo };
}

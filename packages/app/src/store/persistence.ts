import { loadProjectText, type Project, serializeProject } from "@harness/core";
import Dexie, { type EntityTable } from "dexie";

// Projects live in IndexedDB (no ~5 MB localStorage ceiling). Each save carries a revision;
// if another tab saved the same project in between, saving stops and the user is told to
// export or save as a copy — the stored copy is never overwritten silently.

type StoredProject = { projectId: string; name: string; json: string; revision: number; updatedAt: number };
type Meta = { key: string; value: string };

class HarnessDB extends Dexie {
  projects!: EntityTable<StoredProject, "projectId">;
  meta!: EntityTable<Meta, "key">;
  constructor() {
    super("harness-sketchpad");
    this.version(1).stores({ projects: "projectId, updatedAt", meta: "key" });
  }
}

export const db = new HarnessDB();

export type SaveResult = "saved" | "unchanged" | "conflict" | "unavailable";

let session = { projectId: "", revision: 0, conflict: false };
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("harness-sketchpad");
channel?.addEventListener("message", (e: MessageEvent<{ projectId: string; revision: number }>) => {
  if (e.data.projectId === session.projectId && e.data.revision !== session.revision) {
    session.conflict = true;
    for (const l of listeners) l();
  }
});

/** Called when another tab changed the project this tab is editing. */
export function onExternalChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const hasConflict = () => session.conflict;

/** Start editing `projectId`: remember the stored revision we are based on. */
export async function beginSession(projectId: string): Promise<void> {
  const row = await db.projects.get(projectId).catch(() => undefined);
  session = { projectId, revision: row?.revision ?? 0, conflict: false };
}

export async function persist(p: Project): Promise<SaveResult> {
  try {
    if (session.projectId !== p.projectId) await beginSession(p.projectId);
    return await db.transaction("rw", db.projects, db.meta, async () => {
      const row = await db.projects.get(p.projectId);
      if (session.conflict || (row && row.revision !== session.revision)) {
        session.conflict = true;
        return "conflict" as const;
      }
      const json = serializeProject(p);
      await db.meta.put({ key: "active", value: p.projectId });
      if (row?.json === json) return "unchanged" as const;
      const revision = (row?.revision ?? 0) + 1;
      await db.projects.put({ projectId: p.projectId, name: p.root.name, json, revision, updatedAt: Date.now() });
      session.revision = revision;
      channel?.postMessage({ projectId: p.projectId, revision });
      return "saved" as const;
    });
  } catch {
    return "unavailable";
  }
}

export async function loadActiveProject(): Promise<Project | null> {
  const active = await db.meta.get("active");
  const row = active ? await db.projects.get(active.value) : undefined;
  return row ? loadProjectText(row.json) : null;
}

export async function listProjects(): Promise<StoredProject[]> {
  return db.projects.orderBy("updatedAt").reverse().toArray();
}

export async function readProject(projectId: string): Promise<Project> {
  const row = await db.projects.get(projectId);
  if (!row) throw new Error("Project not found");
  return loadProjectText(row.json);
}

export async function deleteProject(projectId: string): Promise<void> {
  await db.projects.delete(projectId);
}

import {
  LIVE_HEARTBEAT_MS,
  LIVE_PATH,
  type LiveCredentials,
  type LiveOutcome,
  type LivePoll,
  type LiveProposal,
  type previewDesignProposal,
} from "@harness/core";
import { toast } from "sonner";
import { create } from "zustand";
import { useEditor } from "./editor";

type Connection = {
  credentials: LiveCredentials;
  projectId: string;
  revision: number;
  published: number;
  timer?: ReturnType<typeof setInterval>;
  syncing?: Promise<void>;
  resolving?: boolean;
};

export const useLiveSession = create<{
  phase: "off" | "opening" | "on";
  key: string;
  revision: number;
  pending: LiveProposal | null;
  outcome: LiveOutcome | null;
  error: string;
  busy: boolean;
}>(() => ({ phase: "off", key: "", revision: 0, pending: null, outcome: null, error: "", busy: false }));
let active: Connection | undefined;
let opening = false;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function post<T>(route: string, data: object, credentials?: LiveCredentials): Promise<T> {
  const res = await fetch(`${LIVE_PATH}/${route}`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      "X-Harness-Editor": "1",
      ...(credentials ? { Authorization: `Bearer ${credentials.ownerToken}` } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
    keepalive: route === "close",
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error("Agent access needs the local editor server. Run pnpm dev and open its local URL.");
  const payload = await res.json();
  if (!res.ok) {
    const detail =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : undefined;
    throw new Error(detail || `Agent access failed (${res.status}).`);
  }
  return payload as T;
}

export function closeLiveSession(error = "") {
  if (active) {
    const c = active;
    active = undefined;
    clearInterval(c.timer);
    void post("close", {}, c.credentials).catch(() => {});
  }
  useLiveSession.setState({ phase: "off", key: "", revision: 0, pending: null, outcome: null, busy: false, error });
}

function sync(c: Connection): Promise<void> {
  if (active !== c || c.resolving) return Promise.resolve();
  if (c.syncing) return c.syncing;
  const { project, activeId, selection } = useEditor.getState();
  const revision = c.revision;
  const selectedNodeId = selection?.kind === "node" ? selection.id : null;
  c.syncing = post<LivePoll>(
    "sync",
    { revision, graphId: activeId, selectedNodeId, ...(c.published !== revision ? { project } : {}) },
    c.credentials,
  )
    .then((poll) => {
      c.published = revision;
      if (active !== c) return;
      const previous = useLiveSession.getState().pending;
      useLiveSession.setState(poll);
      if (poll.pending && previous?.id !== poll.pending.id && useEditor.getState().dialog?.name !== "agent-access") {
        toast("Agent changes ready to review", {
          action: { label: "Review", onClick: () => useEditor.getState().setUi({ dialog: { name: "agent-access" } }) },
        });
      }
    })
    .catch((error) => {
      if (active === c) closeLiveSession(errorMessage(error));
    })
    .finally(() => {
      c.syncing = undefined;
      if (active === c && !c.resolving) {
        const now = useEditor.getState();
        if (revision !== c.revision || now.activeId !== activeId || now.selection !== selection) void sync(c);
      }
    });
  return c.syncing;
}

export async function openLiveSession() {
  if (active || opening) return;
  opening = true;
  useLiveSession.setState({ phase: "opening", error: "" });
  const projectId = useEditor.getState().project.projectId;
  try {
    const credentials = await post<LiveCredentials>("open", {});
    if (useEditor.getState().project.projectId !== projectId) {
      void post("close", {}, credentials).catch(() => {});
      closeLiveSession("The project changed. Open a new session to share it.");
      return;
    }
    const c: Connection = { credentials, projectId, revision: 1, published: 0 };
    active = c;
    useLiveSession.setState({ revision: 1 });
    await sync(c);
    if (active === c) {
      c.timer = setInterval(() => {
        void sync(c);
      }, LIVE_HEARTBEAT_MS);
      useLiveSession.setState({ phase: "on", key: credentials.agentToken });
    }
  } catch (error) {
    closeLiveSession(errorMessage(error));
  } finally {
    opening = false;
  }
}

useEditor.subscribe((s, before) => {
  if (!active) return;
  if (s.project.projectId !== active.projectId) return closeLiveSession("Session closed because you switched projects.");
  if (s.project !== before.project) {
    active.revision++;
    useLiveSession.setState({ revision: active.revision });
  }
  if (s.project !== before.project || s.activeId !== before.activeId || s.selection !== before.selection) void sync(active);
});
if (typeof window !== "undefined") window.addEventListener("pagehide", () => closeLiveSession());

export async function resolveLiveProposal(
  pending: LiveProposal,
  review?: { base: ReturnType<typeof useEditor.getState>["project"]; preview: ReturnType<typeof previewDesignProposal> },
) {
  const c = active;
  if (!c || c.resolving) return;
  c.resolving = true;
  useLiveSession.setState({ busy: true, error: "" });
  try {
    await c.syncing;
    if (active !== c || useLiveSession.getState().pending?.id !== pending.id) return;
    const editor = useEditor.getState();
    const stale = pending.proposal.baseRevision !== c.revision || (review && review.base !== editor.project);
    if (!stale && review) {
      // Replace only the document, not the project/session; Zustand/zundo records a single undo entry.
      useEditor.setState({ project: review.preview.project });
    }
    const state = stale ? "stale" : review ? "applied" : "rejected";
    const poll = await post<LivePoll>("resolve", { id: pending.id, state }, c.credentials);
    if (active === c) useLiveSession.setState(poll);
  } catch (error) {
    if (active === c) closeLiveSession(`Agent access closed: ${errorMessage(error)}`);
  } finally {
    c.resolving = false;
    if (active === c) {
      useLiveSession.setState({ busy: false });
      void sync(c);
    }
  }
}

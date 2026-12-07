import { previewDesignProposal } from "@harness/core";
import { useMemo } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Eyebrow, Hint, Section } from "@/components/ui/form";
import { useEditor } from "@/store/editor";
import { closeLiveSession, openLiveSession, resolveLiveProposal, useLiveSession } from "@/store/live-session";

export function AgentAccess() {
  const { phase, key, revision, pending, outcome, error, busy } = useLiveSession();
  const project = useEditor((s) => s.project);
  const preview = useMemo(() => {
    if (!pending) return null;
    if (pending.proposal.baseRevision !== revision)
      return { error: "The design changed. Ask the agent to read the design and propose again." };
    try {
      return { base: project, preview: previewDesignProposal(project, pending.proposal) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [pending, project, revision]);
  return (
    <Dialog
      open
      title="Agent access"
      onOpenChange={(open) => {
        if (!open) useEditor.getState().setUi({ dialog: null });
      }}
      description="Let a local CLI read this project and propose design changes. Only you can apply them."
    >
      <div className="my-3 flex items-center justify-between gap-2">
        <strong className="text-sm">{phase === "on" ? `Session open · revision ${revision}` : "No active session"}</strong>
        {phase === "on" ? (
          <Button onClick={() => closeLiveSession()} disabled={busy}>
            Close session
          </Button>
        ) : (
          <Button variant="primary" disabled={phase === "opening"} onClick={() => void openLiveSession()}>
            {phase === "opening" ? "Opening…" : "Open local session"}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="my-2 text-sm text-danger">
          {error}
        </p>
      )}
      {phase === "on" && (
        <>
          <Hint>
            Share the session key only with an agent you trust. It can read this project until you close the session, switch projects, or
            close this tab.
          </Hint>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(key).then(
                  () => toast("Session key copied"),
                  () => toast.error("Could not copy the session key"),
                )
              }
            >
              Copy session key
            </Button>
            <Button
              onClick={() =>
                void navigator.clipboard
                  .writeText(`export HARNESS_URL='${window.location.origin}'\nexport HARNESS_SESSION='${key}'\npnpm harness live summary`)
                  .then(
                    () => toast("CLI setup copied"),
                    () => toast.error("Could not copy the CLI setup"),
                  )
              }
            >
              Copy CLI setup
            </Button>
          </div>
          <Hint>
            Run <code>pnpm harness live --help</code> in the project checkout. Reads start small: summary, then graph or node as needed.
          </Hint>
        </>
      )}
      {pending && (
        <Section>
          <Eyebrow>Review agent changes</Eyebrow>
          <h3 className="mt-1 font-semibold">{pending.proposal.title}</h3>
          {preview && "error" in preview && (
            <p role="alert" className="my-2 whitespace-pre-line text-sm text-danger">
              {preview.error}
            </p>
          )}
          {preview?.preview && (
            <>
              <Hint>Graph: {preview.preview.graphName}</Hint>
              {preview.preview.review.length ? (
                <ol className="scrollbar-thin grid max-h-[45vh] gap-2 overflow-y-auto text-sm">
                  {preview.preview.review.map((change, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered preview; the same change may appear twice.
                    <li key={`${i}:${change.text}`} className="break-words rounded-md bg-raised p-2">
                      <strong>{change.text}</strong>
                      {change.before !== undefined && <p className="whitespace-pre-wrap text-muted">Before: {change.before || "Empty"}</p>}
                      {change.after !== undefined && (
                        <p className="whitespace-pre-wrap text-muted">
                          {change.before === undefined ? "" : "After: "}
                          {change.after || "Empty"}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <Hint>No changes to apply.</Hint>
              )}
              <Hint>
                Project after applying: {preview.preview.validation.errors} errors · {preview.preview.validation.warnings} warnings.
              </Hint>
              {!!preview.preview.newIssues.length && (
                <details className="mb-2 text-sm">
                  <summary className="cursor-pointer">New validation issues ({preview.preview.newIssues.length})</summary>
                  <ul className="list-disc pl-5 text-muted">
                    {preview.preview.newIssues.map((issue, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: read-only validation list; duplicate messages are allowed.
                      <li key={`${i}:${issue.code}`}>{issue.message}</li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          <div className="mt-3 flex gap-2">
            <Button disabled={busy} onClick={() => void resolveLiveProposal(pending)}>
              Reject proposal
            </Button>
            <Button
              variant="primary"
              disabled={busy || !preview?.preview?.review.length}
              onClick={() => {
                if (preview?.preview) void resolveLiveProposal(pending, { base: preview.base, preview: preview.preview });
              }}
            >
              Apply changes
            </Button>
          </div>
        </Section>
      )}
      {!pending && outcome && (
        <Hint>
          Last proposal: {outcome.title} · {outcome.state === "stale" ? "stale (the design changed)" : outcome.state}.
        </Hint>
      )}
    </Dialog>
  );
}

import {
  type Agent,
  allGraphs,
  CONTROL_MODES,
  type ControlMode,
  isTargetImplemented,
  MODEL_TIERS,
  type ModelTier,
  PACKAGE_ORIGINS,
  type Package,
  packageUi,
  packageUsage,
  TARGET_RUNTIMES,
  targetOptions,
} from "@harness/core";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, Dialog } from "@/components/ui/dialog";
import { Checkbox, Eyebrow, Field, Hint, NativeSelect, Section } from "@/components/ui/form";
import { RUNTIME_LABEL } from "@/lib/roles";
import { TextField } from "@/panels/Inspector";
import { addAgent, addPackage, editAgent, editPackage, removeAgent, removePackage, setProjectTarget } from "@/store/actions";
import { useEditor } from "@/store/editor";

/** The values the target's adapter offers, plus the current one so an invalid value stays visible (the rules flag it). */
const offered = <T extends string>(values: readonly T[], current: T | undefined): T[] =>
  current && !values.includes(current) ? [...values, current] : [...values];

const close = () => useEditor.getState().setUi({ dialog: null });
const open = (name: "target" | "packages" | "agents") => useEditor.getState().setUi({ dialog: { name } });

function Shell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={title}
      description={description}
      footer={footer}
      className="w-[min(640px,94vw)]"
    >
      {children}
    </Dialog>
  );
}

/** Comma or newline separated text to a list; empty means "not set". */
const parseList = (text: string): string[] | undefined => {
  const items = text
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
};
const listText = (items: readonly string[] | undefined) => (items ?? []).join("\n");

/** Optional text: empty removes the field. */
const optional = (text: string) => text.trim() || undefined;

export function TargetDialog() {
  const target = useEditor((s) => s.project.target);
  const packages = useEditor((s) => s.project.packages?.length ?? 0);
  const agents = useEditor((s) => s.project.agents?.length ?? 0);
  return (
    <Shell
      title="Target"
      description="The runtime this design will be implemented on. With a target set, validation adds that runtime's checks and exports include a build plan."
    >
      <Field label="Runtime">
        {(id) => (
          <NativeSelect
            id={id}
            data-testid="target-runtime"
            options={[["", "None"], ...TARGET_RUNTIMES.map((r) => [r, RUNTIME_LABEL[r] ?? r] as const)]}
            value={target?.runtime ?? ""}
            onChange={(e) => {
              const runtime = TARGET_RUNTIMES.find((r) => r === e.target.value);
              setProjectTarget(runtime ? { ...target, runtime } : undefined);
            }}
          />
        )}
      </Field>
      {target && !isTargetImplemented(target.runtime) && (
        <Hint>
          {RUNTIME_LABEL[target.runtime] ?? target.runtime} has no adapter yet: build plan, scaffold and conformance check are not available
          for it.
        </Hint>
      )}
      {target && (
        <>
          <TextField
            label="Version"
            help="Version or revision of the runtime this design targets."
            value={target.version ?? ""}
            onCommit={(v) => setProjectTarget({ ...target, version: optional(v) })}
          />
          <Field label="Control mode" help="How the agents are driven: by a person, or by code around them.">
            {(id) => (
              <NativeSelect
                id={id}
                options={[["", "Not set"], ...offered(targetOptions(target).controlModes, target.control).map((m) => [m, m] as const)]}
                value={target.control ?? ""}
                onChange={(e) => {
                  const control = CONTROL_MODES.find((m) => m === e.target.value);
                  setProjectTarget({ ...target, control });
                }}
              />
            )}
          </Field>
        </>
      )}
      <Section>
        <Eyebrow>Around the target</Eyebrow>
        <div className="my-2 flex flex-wrap gap-1.5">
          <Button onClick={() => open("packages")}>Packages · {packages}</Button>
          <Button onClick={() => open("agents")}>Agents · {agents}</Button>
        </div>
      </Section>
    </Shell>
  );
}

function PackageForm({ pkg }: { pkg: Package }) {
  const target = useEditor((s) => s.project.target);
  const allowed = targetOptions(target);
  const set = (patch: Partial<{ [K in keyof Package]: Package[K] | undefined }>) => editPackage(pkg.id, patch);
  const resource = (key: keyof NonNullable<Package["resources"]>, label: string) => (
    <TextField
      key={key}
      label={label}
      value={listText(pkg.resources?.[key])}
      onCommit={(v) => {
        const next = { ...pkg.resources, [key]: parseList(v) };
        for (const k of Object.keys(next) as (keyof typeof next)[]) if (!next[k]) delete next[k];
        set({ resources: Object.keys(next).length ? next : undefined });
      }}
      multiline
    />
  );
  const ui = packageUi(target);
  const pinned = ui.isPinned(pkg);
  return (
    <>
      <TextField label="Name" value={pkg.name} onCommit={(v) => set({ name: v.trim() || "Package" })} />
      <div className="grid grid-cols-3 gap-2">
        <Field label="Origin">
          {(id) => (
            <NativeSelect
              id={id}
              options={PACKAGE_ORIGINS}
              value={pkg.origin}
              onChange={(e) => set({ origin: e.target.value as Package["origin"] })}
            />
          )}
        </Field>
        <Field label="Source">
          {(id) => (
            <NativeSelect
              id={id}
              options={offered(allowed.packageSources, pkg.source)}
              value={pkg.source}
              onChange={(e) => set({ source: e.target.value as Package["source"] })}
            />
          )}
        </Field>
        <Field label="Scope">
          {(id) => (
            <NativeSelect
              id={id}
              options={offered(allowed.packageScopes, pkg.scope)}
              value={pkg.scope}
              onChange={(e) => set({ scope: e.target.value as Package["scope"] })}
            />
          )}
        </Field>
      </div>
      {ui.marketplaceSources.includes(pkg.source) && (
        <TextField
          label="Marketplace"
          help={ui.marketplaceHelp}
          value={pkg.marketplace ?? ""}
          onCommit={(v) => set({ marketplace: optional(v) })}
        />
      )}
      <TextField label="Spec" help={ui.specHelp} value={pkg.spec} onCommit={(v) => set({ spec: v.trim() })} />
      {pkg.origin === "third-party" && (
        <p className={pinned ? "-mt-1 mb-2 text-xs text-muted" : "-mt-1 mb-2 text-xs text-warning"} data-testid="pin-hint">
          {pinned ? "Pinned." : ui.unpinnedHint}
        </p>
      )}
      <div className="grid grid-cols-2 gap-x-2">
        <TextField label="Version" value={pkg.version ?? ""} onCommit={(v) => set({ version: optional(v) })} />
        <TextField label="License" value={pkg.license ?? ""} onCommit={(v) => set({ license: optional(v) })} />
      </div>
      <TextField label="Repository" value={pkg.repo ?? ""} onCommit={(v) => set({ repo: optional(v) })} />
      {ui.resourceKinds.length > 0 && (
        <Section>
          <Eyebrow>Resources</Eyebrow>
          <Hint>Optional filter that only narrows what the package declares. One entry per line or comma separated.</Hint>
          <div className="grid grid-cols-2 gap-x-2">
            {ui.resourceKinds.map((key) => resource(key, key.charAt(0).toUpperCase() + key.slice(1)))}
          </div>
        </Section>
      )}
      <TextField label="Notes" multiline value={pkg.notes} onCommit={(v) => set({ notes: v })} />
    </>
  );
}

export function PackagesDialog() {
  const project = useEditor((s) => s.project);
  const ui = packageUi(project.target);
  const [editing, setEditing] = useState<string | null>(null);
  const pkg = (project.packages ?? []).find((x) => x.id === editing);
  const remove = (p: Package) => {
    const { count } = packageUsage(project, p.id);
    if (count && !confirm(`“${p.name}” is used by ${count} block(s), component(s) or agent(s). Delete it and remove those references?`))
      return;
    removePackage(p.id);
    setEditing(null);
  };
  return (
    <Shell
      title="Packages"
      description="Extension packages that contribute blocks to the design, third-party or your own. Assign a block to a package in the inspector."
      footer={
        editing ? (
          <Button onClick={() => setEditing(null)}>Back to list</Button>
        ) : (
          <Button variant="primary" data-testid="add-package" onClick={() => setEditing(addPackage())}>
            Add package
          </Button>
        )
      }
    >
      {pkg ? (
        <>
          <PackageForm key={pkg.id} pkg={pkg} />
          <Button variant="danger" onClick={() => remove(pkg)}>
            Delete package
          </Button>
        </>
      ) : (
        <>
          {!project.packages?.length && <Hint>No packages yet.</Hint>}
          {(project.packages ?? []).map((p) => {
            const { count } = packageUsage(project, p.id);
            const unpinned = p.origin === "third-party" && !ui.isPinned(p);
            return (
              <Card
                key={p.id}
                title={p.name}
                detail={`${p.origin} · ${p.source}${p.spec ? ` · ${p.spec}` : ""}`}
                onClick={() => setEditing(p.id)}
              >
                <small className="mt-1 block text-xs text-muted">
                  Used by {count} {count === 1 ? "reference" : "references"}
                  {unpinned && <span className="text-warning"> · not pinned</span>}
                </small>
              </Card>
            );
          })}
        </>
      )}
    </Shell>
  );
}

function AgentForm({ agent }: { agent: Agent }) {
  const project = useEditor((s) => s.project);
  const set = (patch: Partial<{ [K in keyof Agent]: Agent[K] | undefined }>) => editAgent(agent.id, patch);
  const graphs = allGraphs(project);
  const packages = project.packages ?? [];
  return (
    <>
      <TextField label="Name" value={agent.name} onCommit={(v) => set({ name: v.trim() || "Agent" })} />
      <TextField label="Role" value={agent.role} onCommit={(v) => set({ role: v })} />
      <Field label="Harness graph" help="The graph that is this agent's harness.">
        {(id) => (
          <NativeSelect
            id={id}
            data-testid="agent-graph"
            options={graphs.map((g) => [g.id, g.name] as const)}
            value={agent.graphId}
            onChange={(e) => set({ graphId: e.target.value })}
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-x-2">
        <Field label="Control mode">
          {(id) => (
            <NativeSelect
              id={id}
              options={[
                ["", "Project default"],
                ...offered(targetOptions(project.target).controlModes, agent.control).map((m) => [m, m] as const),
              ]}
              value={agent.control ?? ""}
              onChange={(e) => set({ control: CONTROL_MODES.find((m): m is ControlMode => m === e.target.value) })}
            />
          )}
        </Field>
        <TextField label="Model" value={agent.model ?? ""} onCommit={(v) => set({ model: optional(v) })} />
      </div>
      <Field label="Model tier" help="Compared with what each crutch was built for.">
        {(id) => (
          <NativeSelect
            id={id}
            data-testid="agent-model-tier"
            options={[["", "Not set"], ...MODEL_TIERS.map((t) => [t, t] as const)]}
            value={agent.modelTier ?? ""}
            onChange={(e) => set({ modelTier: MODEL_TIERS.find((t): t is ModelTier => t === e.target.value) })}
          />
        )}
      </Field>
      <TextField
        label="Tools"
        multiline
        help="Allowlist of tool names, one per line or comma separated. Empty means the defaults."
        value={listText(agent.tools)}
        onCommit={(v) => set({ tools: parseList(v) })}
      />
      <Section>
        <Eyebrow>Packages</Eyebrow>
        <Hint>
          {agent.packages ? "Only the checked packages are enabled for this agent." : "No selection: every project package is enabled."}
        </Hint>
        {packages.map((p) => (
          <Checkbox
            key={p.id}
            label={p.name}
            checked={agent.packages?.includes(p.id) ?? false}
            onChange={(e) => {
              const next = e.target.checked ? [...(agent.packages ?? []), p.id] : (agent.packages ?? []).filter((x) => x !== p.id);
              set({ packages: next.length ? next : undefined });
            }}
          />
        ))}
        {!packages.length && <Hint>Add packages first.</Hint>}
      </Section>
      <TextField label="Notes" multiline value={agent.notes} onCommit={(v) => set({ notes: v })} />
    </>
  );
}

export function AgentsDialog() {
  const project = useEditor((s) => s.project);
  const [editing, setEditing] = useState<string | null>(null);
  const agent = (project.agents ?? []).find((x) => x.id === editing);
  const graphName = (id: string) => allGraphs(project).find((g) => g.id === id)?.name ?? id;
  return (
    <Shell
      title="Agents"
      description="The agents in this system. Each one has its own harness graph; shared packages and tools are listed per agent."
      footer={
        editing ? (
          <Button onClick={() => setEditing(null)}>Back to list</Button>
        ) : (
          <Button variant="primary" data-testid="add-agent" onClick={() => setEditing(addAgent())}>
            Add agent
          </Button>
        )
      }
    >
      {agent ? (
        <>
          <AgentForm key={agent.id} agent={agent} />
          <Button
            variant="danger"
            onClick={() => {
              removeAgent(agent.id);
              setEditing(null);
            }}
          >
            Delete agent
          </Button>
        </>
      ) : (
        <>
          {!project.agents?.length && <Hint>No agents yet.</Hint>}
          {(project.agents ?? []).map((a) => (
            <Card
              key={a.id}
              title={a.name}
              detail={`${a.role || "No role"} · harness: ${graphName(a.graphId)}`}
              onClick={() => setEditing(a.id)}
            />
          ))}
        </>
      )}
    </Shell>
  );
}

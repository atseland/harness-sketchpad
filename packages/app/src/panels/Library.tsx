import { BLUEPRINTS, blockDef, GROUP_NAMES, LIBRARY_BLOCKS, NODE_ROLES, ROOT_ID } from "@harness/core";
import { X } from "lucide-react";
import { type DragEvent, type ReactNode, useMemo, useState } from "react";
import { BlockGlyph } from "@/components/BlockGlyph";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { ROLE_HINT, ROLE_LABEL, roleColor } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { addItem } from "@/store/actions";
import { activeGraph, useEditor } from "@/store/editor";

function Item({ type, mark, name, sub, className }: { type: string; mark: ReactNode; name: string; sub: string; className?: string }) {
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData("application/x-harness-node", type);
    e.dataTransfer.setData("text/plain", type);
    e.dataTransfer.effectAllowed = "copy";
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: Firefox won't start HTML5 drags from a <button>; this div carries role, focus and keys.
    <div
      role="button"
      tabIndex={0}
      draggable
      data-testid={`library-${type}`}
      onDragStart={onDragStart}
      onClick={() => addItem(type)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          addItem(type);
        }
      }}
      className={cn(
        "group flex cursor-grab items-center gap-2.5 rounded-lg border border-transparent px-2 py-1.5 select-none transition-colors duration-100 ease-out hover:border-line hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing",
        className,
      )}
    >
      {mark}
      <div className="min-w-0">
        <div className="truncate text-[13px] leading-[18px] font-medium">{name}</div>
        <div className="truncate text-xs leading-4 text-muted" title={sub}>
          {sub}
        </div>
      </div>
      <span className="ml-auto text-base text-faint opacity-0 transition-opacity duration-100 group-hover:opacity-100">+</span>
    </div>
  );
}

const Category = ({ children }: { children: ReactNode }) => (
  <div className="mt-4 mb-1 ml-2 text-[11px] leading-4 font-medium tracking-[0.8px] text-muted uppercase">{children}</div>
);

/** Shared components of the project, and the needs of the open subharness definition. */
function SharedSection({ q }: { q: string }) {
  const components = useEditor((s) => s.project.components);
  const graph = useEditor(activeGraph);
  const setUi = useEditor((s) => s.setUi);
  const match = (text: string) => !q || `${text} shared component need`.toLowerCase().includes(q);
  const shown = components.filter((c) => match(`${c.label} ${c.type}`));
  const needs = graph.id === ROOT_ID ? [] : graph.needs.filter((x) => match(`${x.name} ${x.type}`));
  const placed = new Set(graph.shared.map((r) => r.ref));
  if (q && !shown.length && !needs.length) return null;
  return (
    <>
      <Category>Shared components</Category>
      {shown.map((c) => {
        const def = blockDef(c.type);
        return (
          <Item
            key={c.id}
            type={`component:${c.id}`}
            name={c.label}
            sub={`${def.name}${placed.has(c.id) ? " · placed here" : ""}`}
            mark={<BlockGlyph block={def} />}
          />
        );
      })}
      {!q && (
        <Button size="sm" className="my-1 w-full" onClick={() => setUi({ dialog: { name: "component" } })} data-testid="new-component">
          + New shared component
        </Button>
      )}
      {graph.id !== ROOT_ID && (
        <>
          <Category>Needs of {graph.name}</Category>
          {needs.map((x) => {
            const def = blockDef(x.type);
            return (
              <Item
                key={x.id}
                type={`need:${x.id}`}
                name={x.name}
                sub={`${def.name}${x.required ? "" : " · optional"} · bound per instance`}
                mark={<BlockGlyph block={def} />}
                className="border-l-2 border-dashed border-l-line"
              />
            );
          })}
          {!q && (
            <Button size="sm" className="my-1 w-full" onClick={() => setUi({ dialog: { name: "need" } })} data-testid="new-need">
              + Declare a need
            </Button>
          )}
        </>
      )}
    </>
  );
}

/** The five role colours, explained once where blocks are picked. */
function RoleLegend() {
  return (
    <div className="mx-4 mb-1 flex flex-wrap gap-x-3 gap-y-1">
      {NODE_ROLES.map((r) => (
        <span key={r} className="flex items-center gap-1.5 text-[11px] leading-4 text-muted" title={ROLE_HINT[r]}>
          <i className="size-2 rounded-full" style={{ background: roleColor(r) }} />
          {ROLE_LABEL[r]}
        </span>
      ))}
    </div>
  );
}

export function Library() {
  const [query, setQuery] = useState("");
  const q = query.toLowerCase();
  const blueprints = useMemo(
    () =>
      Object.values(BLUEPRINTS).filter((b) =>
        `${b.name} ${b.subtitle} ${b.key} reference blueprint harness repository`.toLowerCase().includes(q),
      ),
    [q],
  );
  const groups = useMemo(
    () =>
      GROUP_NAMES.map((group) => ({
        group,
        blocks: LIBRARY_BLOCKS.filter(
          (d) =>
            d.group === group &&
            `${d.id} ${d.name} ${d.description} ${d.group} ${d.fields.map((f) => f.label).join(" ")} ${d.mcpTools?.join(" ") ?? ""}`
              .toLowerCase()
              .includes(q),
        ),
      })).filter((g) => g.blocks.length),
    [q],
  );
  const count = groups.reduce((n, g) => n + g.blocks.length, 0);

  return (
    <>
      <div className="flex items-center gap-2 py-2 pr-2 pl-4">
        <span className="font-display text-base font-semibold">Building blocks</span>
        <span className="ml-auto font-mono text-[11px] text-faint">
          {count}
          {blueprints.length ? ` + ${blueprints.length}` : ""}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 rounded-full"
          aria-label="Close building blocks"
          onClick={() => useEditor.getState().setUi({ leftOpen: false })}
        >
          <X size={15} strokeWidth={1.75} />
        </Button>
      </div>
      <RoleLegend />
      <Input
        className="mx-3 mt-1 mb-2 w-[calc(100%-24px)]"
        placeholder="Search nodes…"
        aria-label="Search nodes"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="scrollbar-thin flex-1 overflow-auto px-2.5 pb-4">
        <SharedSection q={q} />
        {blueprints.length > 0 && <Category>Repository blueprints</Category>}
        {blueprints.map((b) => (
          <Item
            key={b.key}
            type={`ref:${b.key}`}
            name={b.name}
            sub={b.subtitle}
            mark={
              <span className="grid size-[29px] shrink-0 place-items-center rounded-md border border-line bg-sunken font-mono text-[12px] font-semibold text-accent">
                {b.mark}
              </span>
            }
          />
        ))}
        {groups.map(({ group, blocks }) => (
          <div key={group}>
            <Category>{group}</Category>
            {blocks.map((d) => (
              <Item key={d.id} type={d.id} name={d.name} sub={d.description} mark={<BlockGlyph block={d} />} />
            ))}
          </div>
        ))}
      </div>
      <div className="border-t border-line px-4 py-2.5 text-xs leading-[18px] text-faint">
        Drag blocks onto the canvas, or click to add. Hover a block to connect its ports.
      </div>
    </>
  );
}

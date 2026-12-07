import { BLUEPRINTS, blockDef, nodeById, outputPort } from "@harness/core";
import { ArrowRight, Search } from "lucide-react";
import { Popover } from "radix-ui";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { BlockGlyph } from "@/components/BlockGlyph";
import { Input } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { submitQuickAdd } from "@/store/actions";
import { activeGraph, useEditor } from "@/store/editor";
import { addCandidates, type QuickAddState } from "./quick-add-model";

type Candidate = ReturnType<typeof addCandidates>[number];

function Picker({ add }: { add: QuickAddState }) {
  const graph = useEditor(activeGraph);
  const setUi = useEditor((s) => s.setUi);
  const candidates = useMemo(() => addCandidates(graph, add.mode), [graph, add.mode]);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const previousFocus = useRef(document.activeElement);
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const matches = (text: string) => q.split(/\s+/).every((word) => text.toLowerCase().includes(word));
  const item = candidates.find((c) => c.def.id === picked);
  const submit = (type: string, port?: Candidate["ports"][number]) => {
    if (!submitQuickAdd(type, port)) setError("The connection changed. Close this picker and try again.");
  };
  const pick = (candidate: Candidate) => {
    if (candidate.ports.length <= 1) submit(candidate.def.id, candidate.ports[0]);
    else {
      setIndex(0);
      setPicked(candidate.def.id);
      requestAnimationFrame(() => list.current?.querySelector("button")?.focus());
    }
  };
  const options = item
    ? item.ports.map((port) => {
        const inlet = item.inputs[port.input];
        const outlet = port.output === undefined ? undefined : item.outputs[port.output];
        return {
          id: `${port.input}-${port.output ?? "in"}`,
          def: item.def,
          name: outlet ? `${inlet?.name} → ${outlet.name}` : (inlet?.name ?? "Input"),
          detail: outlet ? `${inlet?.type} → ${outlet.type}` : (inlet?.type ?? ""),
          run: () => submit(item.def.id, port),
        };
      })
    : [
        ...candidates
          .filter(({ def }) => matches(`${def.name} ${def.id} ${def.group} ${def.description}`))
          .map((candidate) => ({
            id: candidate.def.id,
            def: candidate.def,
            name: candidate.def.name,
            detail: candidate.def.description,
            run: () => pick(candidate),
          })),
        ...(add.mode.kind === "canvas"
          ? [
              { id: "subharness", name: "New subharness", detail: "Create a reusable graph with its own interface" },
              ...Object.values(BLUEPRINTS).map((b) => ({ id: `ref:${b.key}`, name: b.name, detail: b.subtitle })),
            ]
              .filter((entry) => matches(`${entry.name} ${entry.detail}`))
              .map((entry) => ({ ...entry, def: blockDef("subharness"), run: () => submit(entry.id) }))
          : []),
      ];

  const move = (e: KeyboardEvent) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
      e.preventDefault();
      const next = (index + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
      setIndex(next);
      const button = list.current?.querySelectorAll("button")[next];
      button?.scrollIntoView({ block: "nearest" });
      if (item || e.target !== input.current) button?.focus({ preventScroll: true });
    } else if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      options[index]?.run();
    }
  };
  const from = add.mode.kind === "output" ? add.mode.from : undefined;
  const port = from && outputPort(graph, { from });
  const title = add.mode.kind === "edge" ? "Insert a block" : from ? "Add connected block" : "Add a block";
  const detail = from
    ? `${nodeById(graph, from.node)?.label ?? "Source"} · ${port?.name ?? "missing output"} · ${port?.type ?? "unavailable"}`
    : add.mode.kind === "edge"
      ? "Only blocks compatible with both ends are shown."
      : "Pick a block to place on the canvas.";
  const close = () => setUi({ quickAdd: null });

  return (
    <Popover.Root open modal onOpenChange={(open) => !open && close()}>
      <Popover.Anchor asChild>
        <span className="pointer-events-none fixed size-px" style={{ left: add.anchor.x, top: add.anchor.y }} aria-hidden="true" />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          aria-labelledby="quick-add-title"
          aria-describedby="quick-add-description"
          side="right"
          align="start"
          sideOffset={10}
          collisionPadding={12}
          className="z-40 flex max-h-[min(390px,var(--radix-popover-content-available-height))] w-[min(352px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-text shadow-panel outline-none"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const el = previousFocus.current;
            if (el instanceof HTMLElement && el.isConnected && el.getClientRects().length) el.focus({ preventScroll: true });
            else document.querySelector<HTMLElement>("[data-testid=canvas]")?.focus({ preventScroll: true });
          }}
          onKeyDown={move}
        >
          <div className="border-b border-line p-3">
            <div id="quick-add-title" className="font-display text-sm font-semibold">
              {item ? `Choose ports · ${item.def.name}` : title}
            </div>
            <p id="quick-add-description" className="mt-0.5 text-xs text-muted">
              {detail}
            </p>
            {item ? (
              <button
                type="button"
                className="mt-2 text-xs text-accent hover:underline"
                onClick={() => {
                  setPicked(null);
                  setIndex(0);
                  requestAnimationFrame(() => input.current?.focus());
                }}
              >
                ← Back to blocks
              </button>
            ) : (
              <div className="relative mt-2">
                <Search size={15} className="pointer-events-none absolute top-2.5 left-2.5 text-muted" aria-hidden="true" />
                <Input
                  ref={input}
                  className="pl-8"
                  aria-label="Find a block"
                  placeholder="Find a block…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setIndex(0);
                    if (list.current) list.current.scrollTop = 0;
                  }}
                />
              </div>
            )}
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-auto p-1.5" ref={list}>
            {options.map((option, i) => (
              <button
                key={option.id}
                type="button"
                aria-label={option.name}
                onClick={option.run}
                onFocus={() => setIndex(i)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent",
                  i === index && "bg-raised",
                )}
              >
                <BlockGlyph block={option.def} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{option.name}</span>
                  <span className="block truncate text-[11px] text-muted">{option.detail}</span>
                </span>
                {i === index && <ArrowRight size={14} className="shrink-0 text-muted" aria-hidden="true" />}
              </button>
            ))}
            {!options.length && (
              <p role="status" className="p-3 text-xs text-muted">
                {q ? "No matching blocks." : "No compatible blocks."}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="border-t border-line p-2 text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-between gap-2 border-t border-line px-3 py-2 text-[11px] text-muted">
            <span>↑ ↓ Navigate · Enter to choose</span>
            <button type="button" onClick={close} className="text-muted hover:text-text">
              Esc to close
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function QuickAdd() {
  const add = useEditor((s) => s.quickAdd);
  return add ? <Picker add={add} /> : null;
}

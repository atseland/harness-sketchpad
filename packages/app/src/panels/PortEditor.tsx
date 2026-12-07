import { LIMITS, makePort, PORT_TYPES, type Port, type PortType } from "@harness/core";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, NativeSelect } from "@/components/ui/form";

type Props = {
  ports: readonly Port[];
  input: boolean;
  onChange: (next: Port[]) => void;
  /** Ask before removing (removing a committed port also removes its connections). */
  confirmRemove?: boolean;
};

/** Edit an ordered, typed port list. Ports keep their ids, so connections survive rename and reorder. */
export function PortEditor({ ports, input, onChange, confirmRemove = true }: Props) {
  const update = (i: number, patch: Partial<Port>) => onChange(ports.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const move = (i: number, d: number) => {
    const next = [...ports];
    [next[i], next[i + d]] = [next[i + d] as Port, next[i] as Port];
    onChange(next);
  };
  return (
    <div>
      {ports.map((p, i) => (
        <div key={p.id} className="my-2 rounded-[7px] border border-line p-2" data-testid={`port-${p.name}`}>
          <div className="flex items-center justify-between gap-1">
            <strong>Port {i + 1}</strong>
            <div className="flex gap-1">
              {i > 0 && (
                <Button size="sm" onClick={() => move(i, -1)} title="Move up">
                  ↑
                </Button>
              )}
              {i < ports.length - 1 && (
                <Button size="sm" onClick={() => move(i, 1)} title="Move down">
                  ↓
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                title="Remove port"
                onClick={() => {
                  if (confirmRemove && !confirm("Remove this port and its connections?")) return;
                  onChange(ports.filter((x) => x.id !== p.id));
                }}
              >
                ×
              </Button>
            </div>
          </div>
          <Field label="Name" className="my-1.5">
            {(id) => (
              <Input
                id={id}
                key={p.name}
                defaultValue={p.name}
                onBlur={(e) => e.target.value.trim() !== p.name && update(i, { name: e.target.value.trim() || "port" })}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            )}
          </Field>
          <Field label="Data type" className="my-1.5">
            {(id) => (
              <NativeSelect id={id} options={PORT_TYPES} value={p.type} onChange={(e) => update(i, { type: e.target.value as PortType })} />
            )}
          </Field>
          <Field label="Schema reference" className="my-1.5">
            {(id) => (
              <Input
                id={id}
                key={p.schema}
                defaultValue={p.schema}
                onBlur={(e) => e.target.value.trim() !== p.schema && update(i, { schema: e.target.value.trim() })}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            )}
          </Field>
          <Checkbox label="Required" checked={p.required} onChange={(e) => update(i, { required: e.target.checked })} />
        </div>
      ))}
      <Button disabled={ports.length >= LIMITS.portsPerSide} onClick={() => onChange([...ports, makePort(input ? "input" : "output")])}>
        + Add port
      </Button>
    </div>
  );
}

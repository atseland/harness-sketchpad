import type { PortType } from "../constants";
import { uid } from "../ids";
import type { Port } from "../schema";

export const makePort = (name = "input", type: PortType = "any", required = false): Port => ({
  id: uid(),
  name,
  type,
  required,
  schema: "",
});

/** `any` is a wildcard; concrete types must match; schema references must match when both are set. */
export function portsCompatible(a: Port | undefined, b: Port | undefined): boolean {
  return !!a && !!b && (a.type === "any" || b.type === "any" || a.type === b.type) && (!a.schema || !b.schema || a.schema === b.schema);
}

/** Comparable port signature, used to detect interface drift. */
export const portSignature = (ports: readonly Port[], withRequired = true): string =>
  JSON.stringify(ports.map((p) => (withRequired ? [p.id, p.name, p.type, p.required, p.schema] : [p.id, p.name, p.type, p.schema])));

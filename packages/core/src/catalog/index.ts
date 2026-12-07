import { z } from "zod";
import { EDGE_KINDS, NODE_ROLES, PORT_TYPES, RELATION_KINDS, STANCES } from "../constants";
import blocksJson from "./data/blocks.json";
import claudeCodeJson from "./data/blueprints/claude-code.json";
import codexJson from "./data/blueprints/codex.json";
import freehandJson from "./data/blueprints/freehand.json";
import opencodeJson from "./data/blueprints/opencode.json";
import piJson from "./data/blueprints/pi.json";
import t3CodeJson from "./data/blueprints/t3-code.json";
import presetsJson from "./data/port-presets.json";
import templatesJson from "./data/templates.json";

// The catalog lives in JSON data files; these schemas type and check them at load time.

const FieldSchema = z.object({
  key: z.string().min(1),
  label: z.string(),
  default: z.string(),
  multiline: z.boolean(),
  options: z.array(z.string()).optional(),
});

const BlockSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name: z.string(),
  icon: z.string().min(1),
  group: z.string(),
  role: z.enum(NODE_ROLES),
  /** Default stance of an instance; absent when the type is neither (models, tools) or it depends on configuration (gate, budget). */
  stance: z.enum(STANCES).optional(),
  description: z.string(),
  outputs: z.array(z.string()),
  fields: z.array(FieldSchema),
  /** Closed-source runtime: a single node with no subgraph and no drill-in. */
  opaque: z.boolean().optional(),
  mcpTools: z
    .array(z.string().regex(/^[a-z][a-z0-9_]*$/))
    .min(1)
    .optional(),
});

const CatalogSchema = z.object({ groups: z.array(z.string()), blocks: z.array(BlockSchema) }).superRefine((c, ctx) => {
  const seen = new Set<string>();
  for (const b of c.blocks) {
    if (seen.has(b.id)) ctx.addIssue({ code: "custom", message: `Duplicate block id ${b.id}` });
    if (!c.groups.includes(b.group)) ctx.addIssue({ code: "custom", message: `Unknown group ${b.group} on ${b.id}` });
    seen.add(b.id);
  }
});

const PortDefSchema = z.object({ name: z.string(), type: z.enum(PORT_TYPES) });
const BlueprintPortSchema = PortDefSchema.extend({ required: z.boolean() });

const PresetsSchema = z.object({
  presets: z.record(z.string(), z.object({ inputs: z.array(PortDefSchema), outputs: z.array(PortDefSchema) })),
  optionalFirstInput: z.array(z.string()),
  noRequiredDefaultInput: z.array(z.string()),
});

const TemplateSchema = z.object({
  name: z.string(),
  description: z.string(),
  nodes: z.array(
    z.object({
      type: z.string(),
      x: z.number(),
      y: z.number(),
      label: z.string().optional(),
      config: z.record(z.string(), z.string()).optional(),
    }),
  ),
  edges: z.array(
    z.object({ from: z.number().int(), port: z.number().int(), to: z.number().int(), kind: z.enum(EDGE_KINDS), label: z.string() }),
  ),
});

const BlueprintSchema = z.object({
  key: z.string(),
  name: z.string(),
  subtitle: z.string(),
  mark: z.string(),
  repo: z.url(),
  revision: z.string(),
  reviewed: z.string(),
  summary: z.string(),
  semantics: z.string(),
  sources: z.array(z.url()),
  interface: z.object({ inputs: z.array(BlueprintPortSchema), outputs: z.array(BlueprintPortSchema) }),
  nodes: z.array(
    z.object({
      key: z.string(),
      type: z.string(),
      label: z.string(),
      col: z.number(),
      row: z.number(),
      notes: z.string(),
      source: z.url(),
      inputs: z.array(PortDefSchema),
      outputs: z.array(PortDefSchema),
      config: z.record(z.string(), z.string()),
    }),
  ),
  edges: z.array(
    z.object({
      from: z.string(),
      fromPort: z.string(),
      to: z.string(),
      toPort: z.string(),
      kind: z.enum(EDGE_KINDS),
      label: z.string(),
    }),
  ),
  layers: z.array(z.object({ name: z.string(), color: z.string(), members: z.array(z.string()) })),
  relations: z.array(z.object({ from: z.string(), to: z.string(), kind: z.enum(RELATION_KINDS), label: z.string() })),
});

export type BlockField = z.infer<typeof FieldSchema>;
export type BlockDef = z.infer<typeof BlockSchema>;
export type PortPreset = z.infer<typeof PresetsSchema>["presets"][string];
export type Template = z.infer<typeof TemplateSchema>;
export type Blueprint = z.infer<typeof BlueprintSchema>;

const catalog = CatalogSchema.parse(blocksJson);
const presets = PresetsSchema.parse(presetsJson);

export const GROUP_NAMES: readonly string[] = catalog.groups;
export const BLOCKS: readonly BlockDef[] = catalog.blocks;
const byId = new Map(BLOCKS.map((b) => [b.id, b]));

export const isOpaqueBlock = (type: string): boolean => byId.get(type)?.opaque === true;
export const isBlockType = (type: string): boolean => byId.has(type);
export function blockDef(type: string): BlockDef {
  const def = byId.get(type);
  if (!def) throw new Error(`Unknown block type: ${type}`);
  return def;
}

/** Blocks shown in the library (the interface boundary blocks are managed by subharnesses). */
export const LIBRARY_BLOCKS: readonly BlockDef[] = BLOCKS.filter((b) => !b.id.startsWith("sub_"));

export const PORT_PRESETS: Readonly<Record<string, PortPreset>> = presets.presets;
export const OPTIONAL_FIRST_INPUT: ReadonlySet<string> = new Set(presets.optionalFirstInput);
export const NO_REQUIRED_DEFAULT_INPUT: ReadonlySet<string> = new Set(presets.noRequiredDefaultInput);

export const TEMPLATES: readonly Template[] = z.array(TemplateSchema).parse(templatesJson);

export const BLUEPRINTS: Readonly<Record<string, Blueprint>> = Object.fromEntries(
  [opencodeJson, piJson, codexJson, t3CodeJson, claudeCodeJson, freehandJson].map((b) => {
    const parsed = BlueprintSchema.parse(b);
    return [parsed.key, parsed];
  }),
);

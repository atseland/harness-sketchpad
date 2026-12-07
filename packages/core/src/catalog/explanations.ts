import { z } from "zod";
import data from "./data/explanations.en.json";

// Editorial content, not project data. A content revision can change without a file migration.
const text = z.string().trim().min(1);
const catalog = z
  .object({
    formatVersion: z.literal(1),
    revision: z.number().int().positive(),
    entries: z.record(text, z.strictObject({ purpose: text, how: text, field: text.optional() })),
  })
  .parse(data);

export const explanationCatalog = { formatVersion: catalog.formatVersion, revision: catalog.revision } as const;
export const explanationTypes = Object.keys(catalog.entries);
export function blockExplanation(type: string): Readonly<(typeof catalog.entries)[string]> {
  const entry = catalog.entries[type];
  if (!entry) throw new Error(`Missing block explanation: ${type}`);
  return entry;
}

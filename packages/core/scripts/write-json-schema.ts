// Writes schema/harness.schema.json from the Zod project schema: `pnpm --filter @harness/core schema`.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { projectJsonSchema } from "../src/schema";

const file = resolve(import.meta.dirname, "../schema/harness.schema.json");
writeFileSync(file, `${JSON.stringify(projectJsonSchema(), null, 2)}\n`);
console.log(`wrote ${file}`);

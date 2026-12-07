import type { Project } from "./schema";
import { adapterFor } from "./targets";
import type { ConformFs, ConformReport } from "./targets/shared";

// Static conformance check of a project directory against a design. It reads files and matches text; it does not
// run the target, so a clean report means "the planned pieces are there", not "the project works". The checks
// belong to the target's adapter.

export { CONFORM_NOTICE } from "./targets/pi/conform";
export type { ConformCode, ConformFinding, ConformFs, ConformReport } from "./targets/shared";
export { parseFrontmatter } from "./targets/shared";

/** Check a project directory against the design. Codes are prefixed `conform_`. Throws TargetNotImplementedError for a runtime without adapter. */
export function conform(p: Project, fs: ConformFs): ConformReport {
  return adapterFor(p.target).conform(p, fs);
}

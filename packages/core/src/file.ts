import { CURRENT_VERSION, FORMAT, LIMITS } from "./constants";
import { formatZodError, type Project, ProjectSchema } from "./schema";

/** Parse and validate a project document. Only the current format version is accepted. */
export function loadProject(raw: unknown): Project {
  if (!raw || typeof raw !== "object") throw new Error("Not a harness project");
  const { format, version } = raw as { format?: unknown; version?: unknown };
  if (format !== FORMAT) throw new Error(`Not a harness project (format must be "${FORMAT}")`);
  if (version !== CURRENT_VERSION)
    throw new Error(`Unsupported project version ${String(version)}; this version reads v${CURRENT_VERSION}`);
  try {
    return ProjectSchema.parse(raw);
  } catch (error) {
    throw new Error(formatZodError(error));
  }
}

/** Parse JSON text (with the import size limit) and load it. */
export function loadProjectText(text: string): Project {
  if (text.length > LIMITS.importBytes) throw new Error("Import exceeds 10 MB");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("File is not valid JSON");
  }
  return loadProject(raw);
}

export const serializeProject = (p: Project): string => `${JSON.stringify(p, null, 2)}\n`;

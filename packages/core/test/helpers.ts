import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const here = (...parts: string[]) => resolve(import.meta.dirname, ...parts);
export const readJson = <T = unknown>(...parts: string[]): T => JSON.parse(readFileSync(here(...parts), "utf8")) as T;

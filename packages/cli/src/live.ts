import { parseArgs } from "node:util";
import { designCatalog, formatZodError, LIVE_PATH, LIVE_PROPOSAL_BYTES, proposalJsonSchema } from "@harness/core";
import type { Io } from "./cli";

export const LIVE_USAGE = `harness live — work with the open editor, without loading the whole project.

Open Agent access in the local editor. Set HARNESS_SESSION to its session key.
HARNESS_URL defaults to http://localhost:5173. Use the editor's URL if different.

  harness live status                 Current revision and latest proposal state
  harness live summary                Graph IDs, names and counts (no node contents)
  harness live graph [graph-id]       Nodes and connections in one graph (default: active graph)
  harness live node [node-id] [--graph <graph-id>]  Defaults to the selected node
  harness live validate [graph-id]    Validation issues for one graph
  harness live snapshot               Full project, only when requested
  harness live propose <file|->       Submit a typed JSON change set for human review
  harness live proposal-schema        JSON Schema for proposals (offline)
  harness live catalog [search]       Find blocks and blueprints (offline)
  harness live catalog --detail <id>  One block or blueprint (offline)
`;

export async function runLive(argv: string[], io: Io, env = process.env): Promise<number> {
  try {
    const {
      positionals: [command, arg, ...rest],
      values,
    } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { graph: { type: "string" }, detail: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    const emit = (data: unknown) => io.out(`${JSON.stringify(data, null, 2)}\n`);
    if (!command || values.help || command === "help") {
      io.out(LIVE_USAGE);
      return 0;
    }
    if (rest.length || (values.graph && command !== "node") || (values.detail && command !== "catalog"))
      throw new Error("Unexpected arguments. Run harness live --help.");
    if (command === "proposal-schema" && !arg) {
      emit(proposalJsonSchema());
      return 0;
    }
    if (command === "catalog") {
      if (arg && values.detail) throw new Error("Use a search term or --detail, not both.");
      emit(designCatalog(arg, values.detail));
      return 0;
    }

    const scoped = command === "graph" || command === "validate";
    if (command === "propose" || command === "node") {
      if (command === "propose" && !arg) throw new Error("propose requires a file or - for stdin.");
    } else if (!scoped && (!["status", "summary", "snapshot"].includes(command) || arg))
      throw new Error("Unknown command or unexpected arguments. Run harness live --help.");

    const key = env.HARNESS_SESSION;
    if (!key || !/^[\w-]{43}$/.test(key)) throw new Error("Set HARNESS_SESSION to the session key shown under Agent access in the editor.");
    const address = new URL(env.HARNESS_URL || "http://localhost:5173");
    if (
      address.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
      address.username ||
      address.password
    ) {
      throw new Error("HARNESS_URL must be a local HTTP editor URL (localhost, 127.0.0.1 or [::1]).");
    }
    const url = new URL(`${LIVE_PATH}/${command === "propose" || command === "status" ? command : "read"}`, address.origin);
    if (url.pathname.endsWith("/read")) {
      url.searchParams.set("view", command);
      const graph = scoped ? arg : values.graph;
      if (graph) url.searchParams.set("graph", graph);
      if (command === "node" && arg) url.searchParams.set("node", arg);
    }
    let body: string | undefined;
    if (command === "propose" && arg) {
      body = await io.read(arg);
      if (Buffer.byteLength(body) > LIVE_PROPOSAL_BYTES) throw new Error("Proposal is too large (max 256 KiB).");
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error(`Cannot reach the local editor at ${address.origin}. Check HARNESS_URL and run pnpm dev.`);
    }
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new Error("This URL does not have the local editor bridge. Run pnpm dev.");
    const data = await response.json();
    if (!response.ok) {
      const detail = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : undefined;
      throw new Error(detail || `Editor request failed (${response.status}).`);
    }
    emit(data);
    return 0;
  } catch (error) {
    io.err(`${formatZodError(error)}\n`);
    return 2;
  }
}

import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";
import {
  DesignProposalSchema,
  formatZodError,
  LIMITS,
  LIVE_PATH,
  LIVE_PROPOSAL_BYTES,
  LIVE_TTL_MS,
  type LiveCredentials,
  type LivePoll,
  type LiveSnapshot,
  ProjectSchema,
  previewDesignProposal,
  readDesign,
} from "../core/src/index";

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Session = LiveCredentials & LivePoll & { expires: number; snapshot: LiveSnapshot };
const token = () => randomBytes(32).toString("base64url");
const send = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(value));
};

async function body(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  if (req.headers["content-type"] !== "application/json") throw new RequestError(415, "Use application/json.");
  if (Number(req.headers["content-length"]) > max) throw new RequestError(413, "Request is too large.");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > max) throw new RequestError(413, "Request is too large.");
    chunks.push(bytes);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  throw new RequestError(400, "Expected a JSON object.");
}

/** Explicitly opened local sessions only. Distinct credentials for the editor and its agent. */
export function liveBridge(): Plugin {
  const mount = (middlewares: Connect.Server) => {
    const sessions = new Map<string, Session>();
    const reap = () => {
      for (const [key, session] of sessions) if (session.expires <= Date.now()) sessions.delete(key);
    };
    const timer = setInterval(reap, 15_000);
    timer.unref();

    const handle = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
      const host = req.headers.host;
      const address = req.socket.remoteAddress;
      if (
        !host ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? "")
      ) {
        throw new RequestError(403, "The live bridge is only available on the local machine.");
      }
      const origin = req.headers.origin;
      const browser = origin === `http://${host}` && req.headers["x-harness-editor"] === "1";
      const route = url.pathname.slice(LIVE_PATH.length);
      const method = req.method;
      reap();
      if (route === "/open" && method === "POST") {
        if (!browser) throw new RequestError(403, "Open a session from the editor.");
        if (sessions.size >= 8) throw new RequestError(429, "Too many editor sessions. Close an existing session first.");
        const credentials = { ownerToken: token(), agentToken: token() };
        sessions.set(credentials.agentToken, {
          ...credentials,
          snapshot: { revision: 0, graphId: "root" },
          expires: Date.now() + LIVE_TTL_MS,
          pending: null,
          outcome: null,
        });
        return send(res, 200, credentials);
      }
      const auth = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      const session =
        auth && (browser ? [...sessions.values()].find((s) => s.ownerToken === auth) : !origin ? sessions.get(auth) : undefined);
      if (!session) throw new RequestError(401, "No active session. Open Agent access in the editor and copy a new session key.");
      const poll = (): LivePoll => ({ pending: session.pending, outcome: session.outcome });
      if (browser && route === "/close" && method === "POST") {
        sessions.delete(session.agentToken);
        return send(res, 200, {});
      }
      if (browser && route === "/sync" && method === "POST") {
        const data = await body(req, LIMITS.importBytes + 65536);
        if (sessions.get(session.agentToken) !== session) throw new RequestError(401, "Editor session has closed.");
        const { revision, graphId, selectedNodeId } = data;
        if (
          typeof revision !== "number" ||
          !Number.isSafeInteger(revision) ||
          revision < 1 ||
          revision < session.snapshot.revision ||
          typeof graphId !== "string"
        ) {
          throw new RequestError(400, "Invalid editor snapshot.");
        }
        if (revision > session.snapshot.revision && !Object.hasOwn(data, "project"))
          throw new RequestError(400, "Revision requires a snapshot.");
        if (Object.hasOwn(data, "project")) session.snapshot.project = ProjectSchema.parse(data.project);
        session.snapshot.revision = revision;
        session.snapshot.graphId = graphId;
        session.snapshot.selectedNodeId = typeof selectedNodeId === "string" ? selectedNodeId : undefined;
        session.expires = Date.now() + LIVE_TTL_MS;
        if (session.pending && session.pending.proposal.baseRevision !== revision) {
          session.outcome = { id: session.pending.id, title: session.pending.proposal.title, state: "stale" };
          session.pending = null;
        }
        return send(res, 200, poll());
      }
      if (browser && route === "/resolve" && method === "POST") {
        const data = await body(req, 4096);
        if (sessions.get(session.agentToken) !== session) throw new RequestError(401, "Editor session has closed.");
        const pending = session.pending;
        if (!pending || pending.id !== data.id) throw new RequestError(409, "Proposal is no longer pending.");
        if (data.state !== "applied" && data.state !== "rejected" && data.state !== "stale")
          throw new RequestError(400, "Unknown review outcome.");
        session.pending = null;
        session.outcome = { id: pending.id, title: pending.proposal.title, state: data.state };
        // Block new proposals against the old snapshot until the newly applied revision is published.
        if (data.state === "applied") session.snapshot.project = undefined;
        return send(res, 200, poll());
      }
      if (!browser && route === "/status" && method === "GET")
        return send(res, 200, { revision: session.snapshot.revision, outcome: session.outcome });
      if (!browser && route === "/read" && method === "GET") {
        const { project, graphId, revision, selectedNodeId } = session.snapshot;
        if (!project) throw new RequestError(409, "Editor snapshot is syncing; retry shortly.");
        const view = url.searchParams.get("view") ?? "summary";
        try {
          return send(res, 200, {
            revision,
            data: readDesign(
              project,
              graphId,
              view,
              url.searchParams.get("graph") ?? undefined,
              url.searchParams.get("node") ?? undefined,
              selectedNodeId,
            ),
          });
        } catch (e) {
          throw new RequestError(400, formatZodError(e));
        }
      }
      if (!browser && route === "/propose" && method === "POST") {
        const proposal = DesignProposalSchema.parse(await body(req, LIVE_PROPOSAL_BYTES));
        if (sessions.get(session.agentToken) !== session) throw new RequestError(401, "Editor session has closed.");
        if (!session.snapshot.project || session.snapshot.revision !== proposal.baseRevision)
          throw new RequestError(409, "Editor revision changed. Read the design again before proposing changes.");
        if (session.pending) throw new RequestError(409, "An existing proposal is awaiting review.");
        const preview = previewDesignProposal(session.snapshot.project, proposal);
        if (!preview.review.length) throw new RequestError(400, "No design changes to review.");
        session.pending = { id: token(), proposal };
        session.outcome = { id: session.pending.id, title: proposal.title, state: "pending" };
        return send(res, 202, session.outcome);
      }
      throw new RequestError(404, "Unknown live bridge operation.");
    };

    middlewares.use((req, res, next) => {
      if (!req.url?.startsWith(`${LIVE_PATH}/`)) return next();
      const url = new URL(req.url, "http://localhost");
      void handle(req, res, url).catch((error: unknown) => {
        if (res.destroyed || res.headersSent) return;
        send(res, error instanceof RequestError ? error.status : 400, { error: formatZodError(error) });
      });
    });
    return () => clearInterval(timer);
  };

  return {
    name: "harness-local-live-bridge",
    configureServer(server) {
      server.httpServer?.once("close", mount(server.middlewares));
    },
    configurePreviewServer(server) {
      server.httpServer.once("close", mount(server.middlewares));
    },
  };
}

import type { DesignProposal } from "./model/design-proposal";
import type { Project } from "./schema";

export const LIVE_PATH = "/__harness_live/v1";
export const LIVE_HEARTBEAT_MS = 1000;
export const LIVE_TTL_MS = 120_000;
export const LIVE_PROPOSAL_BYTES = 256 * 1024;

export type LiveSnapshot = { revision: number; graphId: string; selectedNodeId?: string; project?: Project };
export type LiveProposal = { id: string; proposal: DesignProposal };
export type LiveOutcome = { id: string; title: string; state: "pending" | "applied" | "rejected" | "stale" };
export type LivePoll = { pending: LiveProposal | null; outcome: LiveOutcome | null };
export type LiveCredentials = { ownerToken: string; agentToken: string };

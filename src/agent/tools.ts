import type { ToolDefinition } from "../llm/types.js";

/**
 * What a tool can ask the call session to do after it runs.
 * - "end": finish speaking, then hang up (sends ConversationRelay `end`).
 * - "transfer": hand off to the human fallback number.
 */
export type ToolEffect = { kind: "end"; reason?: string } | { kind: "transfer"; reason?: string };

export interface ToolContext {
  callSid: string;
  from: string;
  to: string;
}

export interface ToolResult {
  /** Fed back to the LLM as the tool result. */
  output: string;
  effect?: ToolEffect;
}

export interface AgentTool {
  definition: ToolDefinition;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

const endCall: AgentTool = {
  definition: {
    name: "end_call",
    description: "Hang up the call. Use only after you have said goodbye to the caller.",
    parameters: {
      type: "object",
      properties: { reason: { type: "string", description: "Short reason for ending the call." } },
    },
  },
  run: (args) => ({ output: "Call will end after your last sentence.", effect: { kind: "end", reason: str(args.reason) } }),
};

const transferToHuman: AgentTool = {
  definition: {
    name: "transfer_to_human",
    description: "Transfer the caller to a human. Tell the caller you are transferring them before calling this.",
    parameters: {
      type: "object",
      properties: { reason: { type: "string", description: "Why the caller needs a human." } },
      required: ["reason"],
    },
  },
  run: (args) => ({ output: "Transfer started.", effect: { kind: "transfer", reason: str(args.reason) } }),
};

/** Example data tool — replace with your real integrations (booking API, database, etc.). */
const getCurrentTime: AgentTool = {
  definition: {
    name: "get_current_time",
    description: "Get the current date and time in a given IANA time zone, e.g. Asia/Jakarta.",
    parameters: {
      type: "object",
      properties: { timeZone: { type: "string", description: "IANA time zone name." } },
      required: ["timeZone"],
    },
  },
  run: (args) => {
    const timeZone = str(args.timeZone) ?? "UTC";
    try {
      const formatted = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone }).format(new Date());
      return { output: `${formatted} (${timeZone})` };
    } catch {
      return { output: `Unknown time zone "${timeZone}".` };
    }
  },
};

export function defaultTools(opts: { humanFallback: boolean }): AgentTool[] {
  return [endCall, getCurrentTime, ...(opts.humanFallback ? [transferToHuman] : [])];
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

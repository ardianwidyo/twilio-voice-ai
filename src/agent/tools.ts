import { remainingEtaMinutes } from "../dispatch/eta.js";
import { wasGivenByCaller } from "./caller-digits.js";
import { findNearestUnit } from "../dispatch/fleet.js";
import type { DispatchStore } from "../dispatch/store.js";
import {
  formatServiceType,
  formatUnitType,
  isServiceType,
  isValidZipCode,
  SERVICE_TYPES,
  type ServiceType,
} from "../dispatch/types.js";
import type { ToolDefinition } from "../llm/types.js";

/**
 * What a tool can ask the call session to do after it runs.
 * - "end": finish speaking, then hang up (sends ConversationRelay `end`).
 * - "transfer": hand off to the human fallback number.
 */
export type ToolEffect =
  | { kind: "end"; reason?: string }
  | {
      kind: "transfer";
      reason?: string;
      /** Injury, crash or danger: the caller must hear 911 advice before the handoff. */
      emergency?: boolean;
    };

export interface ToolContext {
  callSid: string;
  from: string;
  to: string;
  /** Everything the caller said or typed so far, so tools can verify details came from the caller. */
  callerText: string;
}

export interface ToolResult {
  /** Fed back to the LLM as the tool result. */
  output: string;
  effect?: ToolEffect;
  /** The tool refused the request (missing or invented detail); the model must ask the caller first. */
  rejected?: boolean;
}

/** A refusal: no filler line is spoken for it, so the agent goes straight to its question. */
function rejected(output: string): ToolResult {
  return { output, rejected: true };
}

export interface AgentTool {
  definition: ToolDefinition;
  /**
   * Short line spoken right before the tool runs when the model called it without saying anything,
   * so the caller never hears dead air during a lookup.
   */
  filler?: string;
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

function makeTransferToHuman(humanFallback: boolean): AgentTool {
  return {
    definition: {
      name: "transfer_to_human",
      description:
        "Transfer the caller to a live human dispatcher. Tell the caller you are transferring them before calling this.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "Why the caller needs a human." },
          emergency: {
            type: "boolean",
            description:
              "True if anyone is injured, there was a crash or fire, a medical emergency, the caller is in an active traffic lane, or pressed 9.",
          },
        },
        required: ["reason", "emergency"],
      },
    },
    run: (args) => {
      if (!humanFallback) {
        return {
          output:
            "Live human agents are currently unavailable on this line. Apologize clearly, and if this is a medical or safety emergency, advise the caller to hang up and dial 911 immediately.",
        };
      }
      return {
        output: "Transfer started.",
        effect: { kind: "transfer", reason: str(args.reason), emergency: args.emergency === true },
      };
    },
  };
}

/** Example data tool — kept for the `default` and `npc` demo personas. */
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
  return [endCall, getCurrentTime, ...(opts.humanFallback ? [makeTransferToHuman(true)] : [])];
}

/** DispatchLine roadside assistance tools (US1–US4). */
export function dispatchTools(opts: { store: DispatchStore; humanFallback: boolean }): AgentTool[] {
  const { store, humanFallback } = opts;

  const checkNearestTowUnit: AgentTool = {
    filler: "One moment, let me check the nearest unit for you.",
    definition: {
      name: "check_nearest_tow_unit",
      description:
        "Check availability and estimated arrival time (ETA) of the nearest roadside service van or flatbed tow truck for a 5-digit US ZIP code and service type.",
      parameters: {
        type: "object",
        properties: {
          zipCode: { type: "string", description: "The 5-digit US ZIP code exactly as the caller said or typed it. Never guess one." },
          serviceType: {
            type: "string",
            enum: [...SERVICE_TYPES],
            description: "Type of roadside issue.",
          },
        },
        required: ["zipCode", "serviceType"],
      },
    },
    run: (args, ctx) => {
      const zipCode = str(args.zipCode) ?? "";
      const serviceType = str(args.serviceType) ?? "";
      const zipError = zipProblem(zipCode, ctx);
      if (zipError) return rejected(zipError);
      if (!isServiceType(serviceType)) {
        return rejected(
          `Unsupported service type "${serviceType}". Supported types: ${SERVICE_TYPES.join(", ")}.`,
        );
      }
      const match = findNearestUnit(zipCode, serviceType);
      const unitLabel = formatUnitType(match.unitType);
      if (match.highDemand) {
        return {
          output: `High demand in ZIP ${zipCode}: no immediate ${unitLabel} is free right now. Estimated priority queue wait is about ${match.etaMinutes} minutes. Ask if they want to create a priority ticket or transfer to a human coordinator.`,
        };
      }
      return {
        output: `Nearest match in ZIP ${zipCode}: ${unitLabel} ${match.unitId} with driver ${match.driverName}, ETA about ${match.etaMinutes} minutes for ${formatServiceType(serviceType)}.`,
      };
    },
  };

  const createDispatchTicket: AgentTool = {
    filler: "One moment while I set up your dispatch.",
    definition: {
      name: "create_dispatch_ticket",
      description:
        "Create and confirm a roadside dispatch ticket after caller safety, issue type, location, 5-digit ZIP code, and vehicle description are collected.",
      parameters: {
        type: "object",
        properties: {
          serviceType: { type: "string", enum: [...SERVICE_TYPES], description: "Type of roadside issue." },
          location: { type: "string", description: "Highway, exit, street, or landmark." },
          zipCode: { type: "string", description: "The 5-digit US ZIP code exactly as the caller said or typed it. Never guess one." },
          vehicleDescription: { type: "string", description: "Color and make/model, e.g. blue Toyota Camry. Use 'unknown vehicle' if the caller could not be understood after two tries." },
          callerSafe: { type: "boolean", description: "True if caller confirmed they are safe and out of traffic." },
          allowDuplicate: {
            type: "boolean",
            description: "Set true only if caller explicitly wants a second active ticket.",
          },
        },
        required: ["serviceType", "location", "zipCode", "vehicleDescription", "callerSafe"],
      },
    },
    run: (args, ctx) => {
      const serviceType = str(args.serviceType) ?? "";
      const location = str(args.location) ?? "";
      const zipCode = str(args.zipCode) ?? "";
      const vehicleDescription = str(args.vehicleDescription) ?? "";
      const callerSafe = args.callerSafe === true;
      const allowDuplicate = args.allowDuplicate === true;

      if (!callerSafe) {
        return rejected(
          "Caller safety is not confirmed yet. Confirm everyone is safe away from traffic first, or call transfer_to_human if they are in danger.",
        );
      }
      const zipError = zipProblem(zipCode, ctx);
      if (zipError) return rejected(zipError);
      if (!isServiceType(serviceType)) {
        return rejected(`Unsupported service type "${serviceType}".`);
      }
      if (!location || !vehicleDescription) {
        return rejected("Missing location or vehicle description. Ask the caller for the missing detail.");
      }

      const result = store.createTicket({
        callerPhone: ctx.from,
        serviceType,
        location,
        zipCode,
        vehicleDescription,
        callerSafe,
        allowDuplicate,
      });

      if (!result.ok) {
        const t = result.existingTicket;
        return {
          output: `An active ticket ${t.ticketId} already exists for this phone number (${formatServiceType(t.serviceType)} at ${t.location}, ETA about ${remainingEtaMinutes(t)} minutes with ${t.driverName}). Ask if they want an update on ${t.ticketId} or need a separate request.`,
        };
      }

      const t = result.ticket;
      const unitLabel = formatUnitType(t.assignedUnitType);
      const demandNote = result.highDemand ? " (priority queue due to high demand)" : "";
      return {
        output: `Ticket ${t.ticketId} created${demandNote}. Assigned ${unitLabel} ${t.assignedUnitId} with ${t.driverName} to ${t.location} (ZIP ${t.zipCode}) for ${t.vehicleDescription}. Estimated arrival: ${t.etaMinutes} minutes.`,
      };
    },
  };

  const getDispatchStatus: AgentTool = {
    filler: "Let me pull that up for you.",
    definition: {
      name: "get_dispatch_status",
      description:
        "Look up an existing roadside dispatch ticket by ticket ID (e.g. DL-1001) or by the caller's phone number if ticket ID is omitted.",
      parameters: {
        type: "object",
        properties: {
          ticketId: { type: "string", description: "Optional ticket ID in DL-XXXX format." },
        },
      },
    },
    run: (args, ctx) => {
      const ticketId = str(args.ticketId);
      const ticket = ticketId ? store.getById(ticketId) : store.getActiveByCaller(ctx.from);
      if (!ticket) {
        return {
          output: ticketId
            ? `No dispatch ticket found for "${ticketId}". Offer to check by their phone number or open a new roadside dispatch request.`
            : "No active dispatch ticket found for this phone number. Ask if they have a ticket ID or would like to open a new roadside request.",
        };
      }
      const unitLabel = formatUnitType(ticket.assignedUnitType);
      return {
        output: `Ticket ${ticket.ticketId} is currently ${ticket.status.replace("_", " ")}. ${unitLabel} ${ticket.assignedUnitId} with ${ticket.driverName} is heading to ${ticket.location} (ZIP ${ticket.zipCode}), ETA about ${remainingEtaMinutes(ticket)} minutes.`,
      };
    },
  };

  const updateDispatchTicket: AgentTool = {
    filler: "One moment, I'm updating your request.",
    definition: {
      name: "update_dispatch_ticket",
      description:
        "Update the location, 5-digit ZIP code, or service type on an existing active dispatch ticket and recalculate unit/ETA if needed.",
      parameters: {
        type: "object",
        properties: {
          ticketId: { type: "string", description: "Existing ticket ID in DL-XXXX format." },
          location: { type: "string", description: "Corrected highway, exit, street, or landmark." },
          zipCode: { type: "string", description: "Corrected 5-digit US ZIP code." },
          serviceType: { type: "string", enum: [...SERVICE_TYPES], description: "Updated roadside issue type." },
        },
        required: ["ticketId"],
      },
    },
    run: (args, ctx) => {
      const ticketId = str(args.ticketId) ?? "";
      const location = str(args.location);
      const zipCode = str(args.zipCode);
      const rawService = str(args.serviceType);

      // The ZIP already on the ticket is known, not a guess (on a callback the caller may never repeat it).
      const isTicketZip = zipCode !== undefined && store.getById(ticketId)?.zipCode === zipCode.trim();
      const zipError = zipCode && !isTicketZip ? zipProblem(zipCode, ctx) : undefined;
      if (zipError) return rejected(zipError);
      let serviceType: ServiceType | undefined;
      if (rawService) {
        if (!isServiceType(rawService)) return rejected(`Unsupported service type "${rawService}".`);
        serviceType = rawService;
      }

      const updated = store.updateTicket(ticketId, { location, zipCode, serviceType });
      if (!updated) {
        return rejected(`Ticket "${ticketId}" was not found.`);
      }
      const unitLabel = formatUnitType(updated.assignedUnitType);
      return {
        output: `Updated ticket ${updated.ticketId}: ${formatServiceType(updated.serviceType)} at ${updated.location} (ZIP ${updated.zipCode}). Assigned ${unitLabel} ${updated.assignedUnitId} with ${updated.driverName}, updated ETA about ${remainingEtaMinutes(updated)} minutes.`,
      };
    },
  };

  return [
    endCall,
    makeTransferToHuman(humanFallback),
    checkNearestTowUnit,
    createDispatchTicket,
    getDispatchStatus,
    updateDispatchTicket,
  ];
}

/** Why a ZIP code cannot be used yet, phrased as an instruction to the model; undefined when it is fine. */
function zipProblem(zipCode: string, ctx: ToolContext): string | undefined {
  if (!isValidZipCode(zipCode)) {
    return `Invalid ZIP code "${zipCode}". Ask the caller to say or type their 5-digit US ZIP code on the keypad.`;
  }
  if (!wasGivenByCaller(zipCode, ctx.callerText)) {
    return `The caller has not given ZIP code ${zipCode}. Do not guess. Ask the caller for their 5-digit ZIP code (they can type it on the keypad).`;
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

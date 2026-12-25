import fs from "node:fs";
import path from "node:path";
import { findNearestUnit } from "./fleet.js";
import {
  ACTIVE_TICKET_STATUSES,
  isServiceType,
  isValidZipCode,
  type DispatchTicket,
  type ServiceType,
  type TicketStatus,
} from "./types.js";

const VALID_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  dispatched: ["en_route", "cancelled"],
  en_route: ["arriving", "cancelled"],
  arriving: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export interface CreateTicketInput {
  callerPhone: string;
  serviceType: ServiceType;
  location: string;
  zipCode: string;
  vehicleDescription: string;
  callerSafe: boolean;
  allowDuplicate?: boolean;
}

export interface UpdateTicketInput {
  location?: string;
  zipCode?: string;
  serviceType?: ServiceType;
  status?: TicketStatus;
}

export type CreateTicketResult =
  | { ok: true; ticket: DispatchTicket; highDemand: boolean }
  | { ok: false; reason: "duplicate"; existingTicket: DispatchTicket };

interface PersistedState {
  nextSeq: number;
  tickets: DispatchTicket[];
}

/** Mask phone numbers for safe diagnostic logging (FR-014, Constitution Principle V). */
export function maskPhone(phone?: string): string {
  if (!phone) return "unknown";
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "***";
  return `***${trimmed.slice(-4)}`;
}

export interface DispatchStoreOptions {
  /** Tickets to start with (oldest first). */
  tickets?: DispatchTicket[];
  /** Supplies unique ticket numbers when several instances share one database. */
  takeNumber?: () => number;
  /** Called with each created or updated ticket. */
  onSave?: (ticket: DispatchTicket) => void;
}

export class DispatchStore {
  private readonly tickets = new Map<string, DispatchTicket>();
  private nextSeq = 1001;

  constructor(
    private readonly filePath?: string,
    private readonly options: DispatchStoreOptions = {},
  ) {
    if (filePath) this.loadFromDisk(filePath);
    if (options.tickets) this.replaceAll(options.tickets);
  }

  /** Swaps the tickets in memory for a fresh copy (oldest first). */
  replaceAll(tickets: readonly DispatchTicket[]): void {
    this.tickets.clear();
    for (const t of tickets) this.tickets.set(t.ticketId, t);
  }

  createTicket(input: CreateTicketInput): CreateTicketResult {
    const zip = input.zipCode.trim();
    const location = input.location.trim();
    const vehicle = input.vehicleDescription.trim();
    if (!isValidZipCode(zip)) throw new Error(`Invalid ZIP code "${input.zipCode}".`);
    if (!isServiceType(input.serviceType)) throw new Error(`Unsupported service type "${input.serviceType}".`);
    if (!location) throw new Error("Location is required.");
    if (!vehicle) throw new Error("Vehicle description is required.");

    if (!input.allowDuplicate && input.callerPhone) {
      const existing = this.getActiveByCaller(input.callerPhone);
      if (existing) {
        return { ok: false, reason: "duplicate", existingTicket: existing };
      }
    }

    const match = findNearestUnit(zip, input.serviceType);
    const now = new Date().toISOString();
    const ticketId = `DL-${this.options.takeNumber?.() ?? this.nextSeq++}`;
    const ticket: DispatchTicket = {
      ticketId,
      callerPhone: input.callerPhone,
      serviceType: input.serviceType,
      location,
      zipCode: zip,
      vehicleDescription: vehicle,
      callerSafe: input.callerSafe,
      assignedUnitId: match.unitId,
      assignedUnitType: match.unitType,
      driverName: match.driverName,
      etaMinutes: match.etaMinutes,
      etaSetAt: now,
      status: "dispatched",
      createdAt: now,
      updatedAt: now,
    };

    this.tickets.set(ticketId, ticket);
    this.saveToDisk();
    this.options.onSave?.(ticket);
    return { ok: true, ticket, highDemand: match.highDemand };
  }

  getById(ticketId: string): DispatchTicket | undefined {
    return this.tickets.get(normalizeTicketId(ticketId));
  }

  getActiveByCaller(callerPhone: string): DispatchTicket | undefined {
    if (!callerPhone.trim()) return undefined;
    const all = [...this.tickets.values()].reverse();
    return all.find((t) => t.callerPhone === callerPhone && ACTIVE_TICKET_STATUSES.has(t.status));
  }

  updateTicket(ticketId: string, patch: UpdateTicketInput): DispatchTicket | undefined {
    const key = normalizeTicketId(ticketId);
    const existing = this.tickets.get(key);
    if (!existing) return undefined;

    if (patch.status && patch.status !== existing.status) {
      const allowed = VALID_TRANSITIONS[existing.status];
      if (!allowed.includes(patch.status)) {
        throw new Error(`Invalid status transition from "${existing.status}" to "${patch.status}".`);
      }
    }

    const nextZip = patch.zipCode !== undefined ? patch.zipCode.trim() : existing.zipCode;
    const nextService = patch.serviceType ?? existing.serviceType;
    const nextLocation = patch.location !== undefined ? patch.location.trim() : existing.location;
    if (!isValidZipCode(nextZip)) throw new Error(`Invalid ZIP code "${nextZip}".`);
    if (!isServiceType(nextService)) throw new Error(`Unsupported service type "${nextService}".`);
    if (!nextLocation) throw new Error("Location cannot be empty.");

    const now = new Date().toISOString();
    const needsRematch = nextZip !== existing.zipCode || nextService !== existing.serviceType;
    const rematch = needsRematch ? findNearestUnit(nextZip, nextService) : null;

    const updated: DispatchTicket = {
      ...existing,
      location: nextLocation,
      zipCode: nextZip,
      serviceType: nextService,
      status: patch.status ?? existing.status,
      ...(rematch
        ? {
            assignedUnitId: rematch.unitId,
            assignedUnitType: rematch.unitType,
            driverName: rematch.driverName,
            etaMinutes: rematch.etaMinutes,
            etaSetAt: now,
          }
        : {}),
      updatedAt: now,
    };

    this.tickets.set(key, updated);
    this.saveToDisk();
    this.options.onSave?.(updated);
    return updated;
  }

  listAll(): DispatchTicket[] {
    return [...this.tickets.values()];
  }

  private loadFromDisk(filePath: string): void {
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (typeof parsed.nextSeq === "number" && parsed.nextSeq >= 1001) {
        this.nextSeq = parsed.nextSeq;
      }
      if (Array.isArray(parsed.tickets)) {
        for (const t of parsed.tickets) {
          if (t?.ticketId) this.tickets.set(t.ticketId, t);
        }
      }
    } catch {
      // Corrupt or unreadable store file: start clean in memory rather than crashing the hotline.
    }
  }

  private saveToDisk(): void {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      const payload: PersistedState = { nextSeq: this.nextSeq, tickets: [...this.tickets.values()] };
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal: keep operating from in-memory Map.
    }
  }
}

export function normalizeTicketId(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (/^DL\d{4}$/.test(cleaned)) return `DL-${cleaned.slice(2)}`;
  return cleaned;
}

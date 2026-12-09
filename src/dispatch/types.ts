export const SERVICE_TYPES = [
  "flat_tire",
  "dead_battery",
  "mechanical_breakdown",
  "out_of_fuel",
  "lockout",
] as const;

export type ServiceType = (typeof SERVICE_TYPES)[number];

export const TICKET_STATUSES = [
  "dispatched",
  "en_route",
  "arriving",
  "completed",
  "cancelled",
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const ACTIVE_TICKET_STATUSES: ReadonlySet<TicketStatus> = new Set([
  "dispatched",
  "en_route",
  "arriving",
]);

export type UnitType = "roadside_van" | "flatbed_tow";

export interface ServiceUnit {
  unitId: string;
  unitType: UnitType;
  driverName: string;
  zipPrefixes: string[];
  capabilities: ServiceType[];
  baseEtaMinutes: number;
  available: boolean;
}

export interface DispatchTicket {
  ticketId: string;
  callerPhone: string;
  serviceType: ServiceType;
  location: string;
  zipCode: string;
  vehicleDescription: string;
  callerSafe: boolean;
  assignedUnitId: string;
  assignedUnitType: UnitType;
  driverName: string;
  etaMinutes: number;
  /** When etaMinutes was estimated (creation or re-match). Older saved tickets fall back to createdAt. */
  etaSetAt?: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
}

export interface UnitMatchResult {
  available: boolean;
  unitId: string;
  unitType: UnitType;
  driverName: string;
  etaMinutes: number;
  highDemand: boolean;
}

export function isServiceType(value: string): value is ServiceType {
  return (SERVICE_TYPES as readonly string[]).includes(value);
}

export function isValidZipCode(zipCode: string): boolean {
  return /^\d{5}$/.test(zipCode.trim());
}

export function formatServiceType(serviceType: ServiceType): string {
  switch (serviceType) {
    case "flat_tire":
      return "flat tire";
    case "dead_battery":
      return "dead battery jump-start";
    case "mechanical_breakdown":
      return "mechanical breakdown tow";
    case "out_of_fuel":
      return "fuel delivery";
    case "lockout":
      return "vehicle lockout";
  }
}

export function formatUnitType(unitType: UnitType): string {
  return unitType === "flatbed_tow" ? "flatbed tow truck" : "roadside service van";
}

import {
  isServiceType,
  isValidZipCode,
  type ServiceType,
  type ServiceUnit,
  type UnitMatchResult,
  type UnitType,
} from "./types.js";

const VAN_SERVICES: ServiceType[] = ["flat_tire", "dead_battery", "out_of_fuel", "lockout"];
const ALL_SERVICES: ServiceType[] = [...VAN_SERVICES, "mechanical_breakdown"];

/** Deterministic local fleet catalog indexed by US ZIP leading digit (0–9). */
export const FLEET_CATALOG: readonly ServiceUnit[] = [
  { unitId: "Unit-04", unitType: "roadside_van", driverName: "Hannah", zipPrefixes: ["0", "1"], capabilities: VAN_SERVICES, baseEtaMinutes: 16, available: true },
  { unitId: "Unit-09", unitType: "flatbed_tow", driverName: "Devon", zipPrefixes: ["0", "1"], capabilities: ALL_SERVICES, baseEtaMinutes: 22, available: true },
  { unitId: "Unit-11", unitType: "roadside_van", driverName: "Carlos", zipPrefixes: ["2", "3"], capabilities: VAN_SERVICES, baseEtaMinutes: 15, available: true },
  { unitId: "Unit-18", unitType: "flatbed_tow", driverName: "Rachel", zipPrefixes: ["2", "3"], capabilities: ALL_SERVICES, baseEtaMinutes: 24, available: true },
  { unitId: "Unit-21", unitType: "roadside_van", driverName: "Omar", zipPrefixes: ["4", "5"], capabilities: VAN_SERVICES, baseEtaMinutes: 14, available: true },
  { unitId: "Unit-26", unitType: "flatbed_tow", driverName: "Tessa", zipPrefixes: ["4", "5"], capabilities: ALL_SERVICES, baseEtaMinutes: 23, available: true },
  { unitId: "Unit-32", unitType: "roadside_van", driverName: "Nadia", zipPrefixes: ["6", "7"], capabilities: VAN_SERVICES, baseEtaMinutes: 17, available: true },
  { unitId: "Unit-39", unitType: "flatbed_tow", driverName: "Trevor", zipPrefixes: ["6", "7"], capabilities: ALL_SERVICES, baseEtaMinutes: 25, available: true },
  { unitId: "Unit-14", unitType: "roadside_van", driverName: "Marcus", zipPrefixes: ["8", "9"], capabilities: VAN_SERVICES, baseEtaMinutes: 18, available: true },
  { unitId: "Unit-27", unitType: "flatbed_tow", driverName: "Elena", zipPrefixes: ["8", "9"], capabilities: ALL_SERVICES, baseEtaMinutes: 24, available: true },
];

export function requiredUnitTypeFor(serviceType: ServiceType): UnitType {
  return serviceType === "mechanical_breakdown" ? "flatbed_tow" : "roadside_van";
}

/**
 * Deterministic nearest-unit matcher (< 1 ms, zero external dependencies).
 * ZIP codes starting with "999" simulate a high-demand zone with delayed availability.
 */
export function findNearestUnit(zipCode: string, serviceType: string): UnitMatchResult {
  const zip = zipCode.trim();
  if (!isValidZipCode(zip)) {
    throw new Error(`Invalid ZIP code "${zipCode}". Expected a 5-digit US ZIP code.`);
  }
  if (!isServiceType(serviceType)) {
    throw new Error(`Unsupported service type "${serviceType}".`);
  }

  const preferredType = requiredUnitTypeFor(serviceType);

  // Simulated high-demand / no immediate unit edge case (spec Edge Cases).
  if (zip.startsWith("999")) {
    return {
      available: false,
      unitId: "Pending-Queue",
      unitType: preferredType,
      driverName: "next available technician",
      etaMinutes: 42,
      highDemand: true,
    };
  }

  const prefix = zip[0]!;
  // Deterministic 0–4 minute variance from last ZIP digit so different ZIPs feel realistic.
  const variance = Number(zip[4]!) % 5;

  const exact = FLEET_CATALOG.find(
    (u) =>
      u.available &&
      u.unitType === preferredType &&
      u.zipPrefixes.includes(prefix) &&
      u.capabilities.includes(serviceType),
  );
  const fallback =
    exact ??
    FLEET_CATALOG.find(
      (u) => u.available && u.zipPrefixes.includes(prefix) && u.capabilities.includes(serviceType),
    );

  if (!fallback) {
    return {
      available: false,
      unitId: "Pending-Queue",
      unitType: preferredType,
      driverName: "next available technician",
      etaMinutes: 40,
      highDemand: true,
    };
  }

  return {
    available: true,
    unitId: fallback.unitId,
    unitType: fallback.unitType,
    driverName: fallback.driverName,
    etaMinutes: fallback.baseEtaMinutes + variance,
    highDemand: false,
  };
}

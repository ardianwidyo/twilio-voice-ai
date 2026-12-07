import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findNearestUnit } from "../src/dispatch/fleet.js";
import { DispatchStore, maskPhone, normalizeTicketId } from "../src/dispatch/store.js";

describe("findNearestUnit", () => {
  it("matches a roadside van for flat_tire in ZIP 94107", () => {
    const unit = findNearestUnit("94107", "flat_tire");
    expect(unit.available).toBe(true);
    expect(unit.highDemand).toBe(false);
    expect(unit.unitType).toBe("roadside_van");
    expect(unit.unitId).toBe("Unit-14");
    expect(unit.driverName).toBe("Marcus");
    expect(unit.etaMinutes).toBeGreaterThanOrEqual(18);
  });

  it("matches a flatbed tow truck for mechanical_breakdown", () => {
    const unit = findNearestUnit("94107", "mechanical_breakdown");
    expect(unit.available).toBe(true);
    expect(unit.unitType).toBe("flatbed_tow");
    expect(unit.unitId).toBe("Unit-27");
    expect(unit.driverName).toBe("Elena");
  });

  it("returns high-demand fallback for 999xx ZIP codes", () => {
    const unit = findNearestUnit("99901", "dead_battery");
    expect(unit.available).toBe(false);
    expect(unit.highDemand).toBe(true);
    expect(unit.unitId).toBe("Pending-Queue");
    expect(unit.etaMinutes).toBeGreaterThan(30);
  });

  it("rejects invalid ZIP codes", () => {
    expect(() => findNearestUnit("941", "flat_tire")).toThrow(/Invalid ZIP/);
    expect(() => findNearestUnit("abcde", "flat_tire")).toThrow(/Invalid ZIP/);
  });
});

describe("DispatchStore", () => {
  it("creates sequential DL-XXXX tickets and enforces duplicate active-ticket guard", () => {
    const store = new DispatchStore();
    const first = store.createTicket({
      callerPhone: "+14155551234",
      serviceType: "flat_tire",
      location: "I-95 Exit 42",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.ticket.ticketId).toBe("DL-1001");
    expect(first.ticket.status).toBe("dispatched");

    // Duplicate without allowDuplicate returns existing ticket
    const dup = store.createTicket({
      callerPhone: "+14155551234",
      serviceType: "dead_battery",
      location: "I-95 Exit 42",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });
    expect(dup.ok).toBe(false);
    if (dup.ok) return;
    expect(dup.existingTicket.ticketId).toBe("DL-1001");

    // With allowDuplicate=true creates DL-1002
    const second = store.createTicket({
      callerPhone: "+14155551234",
      serviceType: "dead_battery",
      location: "Main St",
      zipCode: "10001",
      vehicleDescription: "red Ford Focus",
      callerSafe: true,
      allowDuplicate: true,
    });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.ticket.ticketId).toBe("DL-1002");
  });

  it("updates location/serviceType with unit rematch and enforces valid status transitions", () => {
    const store = new DispatchStore();
    const created = store.createTicket({
      callerPhone: "+14155559999",
      serviceType: "flat_tire",
      location: "I-95 Exit 24",
      zipCode: "94107",
      vehicleDescription: "silver Honda Civic",
      callerSafe: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const updated = store.updateTicket("dl1001", {
      location: "I-95 Exit 42",
      serviceType: "mechanical_breakdown",
      status: "en_route",
    });
    expect(updated?.location).toBe("I-95 Exit 42");
    expect(updated?.assignedUnitType).toBe("flatbed_tow");
    expect(updated?.status).toBe("en_route");

    // Invalid jump: en_route -> completed (must pass through arriving)
    expect(() => store.updateTicket("DL-1001", { status: "completed" })).toThrow(/Invalid status transition/);
  });

  it("persists and reloads tickets from JSON file", () => {
    const tmpFile = path.join(os.tmpdir(), `dispatch-test-${Date.now()}.json`);
    try {
      const s1 = new DispatchStore(tmpFile);
      s1.createTicket({
        callerPhone: "+14155550001",
        serviceType: "out_of_fuel",
        location: "Route 101 Mile 12",
        zipCode: "94107",
        vehicleDescription: "white Subaru Outback",
        callerSafe: true,
      });

      const s2 = new DispatchStore(tmpFile);
      const loaded = s2.getById("DL-1001");
      expect(loaded?.vehicleDescription).toBe("white Subaru Outback");
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });
});

describe("maskPhone & normalizeTicketId", () => {
  it("masks phone numbers to last 4 digits", () => {
    expect(maskPhone("+14155551234")).toBe("***1234");
    expect(maskPhone("123")).toBe("***");
    expect(maskPhone(undefined)).toBe("unknown");
  });

  it("normalizes ticket IDs", () => {
    expect(normalizeTicketId("dl 1001")).toBe("DL-1001");
    expect(normalizeTicketId("DL-1042")).toBe("DL-1042");
  });
});

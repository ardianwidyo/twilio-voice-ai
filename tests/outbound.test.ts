import { describe, expect, it } from "vitest";
import { buildOutboundGreeting, outboundCallbackParameters } from "../src/agent/personas.js";
import { DispatchStore } from "../src/dispatch/store.js";
import { remainingEtaMinutes } from "../src/dispatch/eta.js";
import { dispatchTools } from "../src/agent/tools.js";

function storeWithTicket() {
  const store = new DispatchStore();
  const result = store.createTicket({
    callerPhone: "+15550007777",
    serviceType: "flat_tire",
    location: "Mission Street by the bakery",
    zipCode: "94107",
    vehicleDescription: "silver Ford Focus",
    callerSafe: true,
  });
  if (!result.ok) throw new Error("seed ticket failed");
  return result.ticket;
}

describe("outboundCallbackParameters", () => {
  it("carries the mode, the spoken greeting and the ticket ID for a known ticket", () => {
    const ticket = storeWithTicket();
    expect(outboundCallbackParameters(ticket)).toEqual({
      mode: "outbound_callback",
      greeting: buildOutboundGreeting(ticket),
      ticketId: ticket.ticketId,
    });
  });

  it("keeps a requested ticket ID even when the ticket is unknown", () => {
    expect(outboundCallbackParameters(undefined, "DL-4242")).toEqual({
      mode: "outbound_callback",
      greeting: buildOutboundGreeting(undefined),
      ticketId: "DL-4242",
    });
  });

  it("omits the ticket ID when there is none", () => {
    expect(outboundCallbackParameters(undefined)).not.toHaveProperty("ticketId");
  });
});

describe("remaining ETA is the same everywhere", () => {
  const MINUTE = 60_000;
  const base = {
    callerPhone: "+15550007777",
    serviceType: "flat_tire" as const,
    location: "Mission Street",
    zipCode: "94107",
    vehicleDescription: "silver Ford Focus",
    callerSafe: true,
    assignedUnitId: "Unit-1",
    assignedUnitType: "service_van" as const,
    driverName: "Marcus",
    etaMinutes: 20,
    status: "dispatched" as const,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
  };
  const at = (minutes: number) => new Date(Date.parse(base.createdAt) + minutes * MINUTE);

  it("counts down from when the ETA was estimated", () => {
    expect(remainingEtaMinutes({ ...base, etaSetAt: base.createdAt }, at(5))).toBe(15);
  });

  it("falls back to the creation time for tickets saved before etaSetAt existed", () => {
    expect(remainingEtaMinutes(base, at(8))).toBe(12);
  });

  it("never drops below one minute", () => {
    expect(remainingEtaMinutes(base, at(90))).toBe(1);
  });

  it("does not restart the countdown when only the location changes", () => {
    const store = new DispatchStore();
    const created = store.createTicket({ ...base, location: "Mission Street" });
    if (!created.ok) throw new Error("seed failed");
    const updated = store.updateTicket(created.ticket.ticketId, { location: "Pine Street gas station" });
    expect(updated?.etaSetAt).toBe(created.ticket.etaSetAt);
  });

  it("speaks the same ETA in the callback greeting and the status lookup", async () => {
    const store = new DispatchStore();
    const created = store.createTicket({ ...base });
    if (!created.ok) throw new Error("seed failed");
    const ticket = created.ticket;
    const status = dispatchTools({ store, humanFallback: true }).find((t) => t.definition.name === "get_dispatch_status");

    const greeting = buildOutboundGreeting(ticket);
    const result = await status!.run({ ticketId: ticket.ticketId }, { callSid: "CA1", from: base.callerPhone, to: "+1555", callerText: "" });

    const minutes = remainingEtaMinutes(ticket);
    expect(greeting).toContain(`about ${minutes} minutes away`);
    expect(result.output).toContain(`ETA about ${minutes} minutes`);
  });
});

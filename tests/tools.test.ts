import { describe, expect, it } from "vitest";
import { dispatchTools, type AgentTool, type ToolContext } from "../src/agent/tools.js";
import { DispatchStore } from "../src/dispatch/store.js";

function tool(store: DispatchStore, name: string): AgentTool {
  const found = dispatchTools({ store, humanFallback: true }).find((t) => t.definition.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function ctx(callerText: string): ToolContext {
  return { callSid: "CA1", from: "+15550001111", to: "+15550002222", callerText };
}

const ticketArgs = {
  serviceType: "dead_battery",
  location: "Oak Avenue",
  zipCode: "60614",
  vehicleDescription: "red Honda Civic",
  callerSafe: true,
};

describe("dispatch tools refuse ZIP codes the caller never gave", () => {
  it("check_nearest_tow_unit asks for the ZIP instead of using an invented one", async () => {
    const result = await tool(new DispatchStore(), "check_nearest_tow_unit").run(
      { zipCode: "90210", serviceType: "dead_battery" },
      ctx("My red Honda Civic has a dead battery on Oak Avenue."),
    );
    expect(result.output).toContain("caller has not given ZIP code 90210");
    expect(result.rejected).toBe(true);
  });

  it("check_nearest_tow_unit works with a ZIP the caller typed", async () => {
    const result = await tool(new DispatchStore(), "check_nearest_tow_unit").run(
      { zipCode: "60614", serviceType: "dead_battery" },
      ctx('[The caller entered keypad digits "60614"]'),
    );
    expect(result.output).toContain("Nearest match in ZIP 60614");
    expect(result.rejected).toBeUndefined();
  });

  it("create_dispatch_ticket does not create a ticket for an invented ZIP", async () => {
    const store = new DispatchStore();
    const result = await tool(store, "create_dispatch_ticket").run(ticketArgs, ctx("dead battery on Oak Avenue"));
    expect(result.output).toContain("caller has not given ZIP code 60614");
    expect(store.getActiveByCaller("+15550001111")).toBeUndefined();
  });

  it("update_dispatch_ticket rejects an invented corrected ZIP but allows other corrections", async () => {
    const store = new DispatchStore();
    await tool(store, "create_dispatch_ticket").run(ticketArgs, ctx("ZIP 60614"));
    const update = tool(store, "update_dispatch_ticket");

    const invented = await update.run({ ticketId: "DL-1001", zipCode: "60601" }, ctx("ZIP 60614, it's Elm Avenue"));
    expect(invented.output).toContain("caller has not given ZIP code 60601");

    const moved = await update.run({ ticketId: "DL-1001", location: "Elm Avenue" }, ctx("ZIP 60614, it's Elm Avenue"));
    expect(moved.output).toContain("Elm Avenue");
  });

  it("update_dispatch_ticket accepts the ticket's own ZIP on a callback where the caller never said it", async () => {
    const store = new DispatchStore();
    await tool(store, "create_dispatch_ticket").run(ticketArgs, ctx("ZIP 60614"));
    const callbackCaller = ctx("Actually I walked to the gas station on Pine Street. Same ZIP code.");

    const result = await tool(store, "update_dispatch_ticket").run(
      { ticketId: "DL-1001", location: "gas station on Pine Street", zipCode: "60614" },
      callbackCaller,
    );

    expect(result.rejected).toBeUndefined();
    expect(store.getById("DL-1001")?.location).toBe("gas station on Pine Street");
  });
});

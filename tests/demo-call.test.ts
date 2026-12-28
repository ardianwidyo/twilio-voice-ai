import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { demoRequestBody, liveBaseUrl, recordCall, type CallRecorder } from "../scripts/lib/demo-call.js";
import { consoleLogger } from "../src/neon/logger.js";

describe("consoleLogger", () => {
  it("sends app log lines to the console writer, one line each, without the trailing newline", () => {
    const lines: string[] = [];
    const app = Fastify({ logger: consoleLogger("info", (line) => lines.push(line)) });
    app.log.info({ ms: 812 }, "time to first token");
    app.log.debug("hidden");
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\n/);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ ms: 812, msg: "time to first token" });
  });
});

describe("demoRequestBody", () => {
  it("defaults to a triage call and turns a ticket ID into a callback", () => {
    expect(demoRequestBody("+6281234567890")).toEqual({ to: "+6281234567890", mode: "inbound_triage" });
    expect(demoRequestBody("+6281234567890", "dl-1004")).toEqual({ to: "+6281234567890", ticketId: "DL-1004" });
  });

  it("rejects a bad number or ticket", () => {
    expect(() => demoRequestBody("081234567890")).toThrow(/E.164/);
    expect(() => demoRequestBody("+6281234567890", "1004")).toThrow(/DL-/);
  });
});

describe("liveBaseUrl", () => {
  it("takes the server from the number's webhook", () => {
    expect(liveBaseUrl("https://live.example/voice")).toBe("https://live.example");
  });

  it("refuses to send the access code to a missing or non-HTTPS server", () => {
    expect(() => liveBaseUrl(undefined)).toThrow();
    expect(() => liveBaseUrl("http://live.example/voice")).toThrow();
    expect(() => liveBaseUrl("https://live.example/other")).toThrow();
  });
});

function fakeRecorder(statuses: string[]): CallRecorder & { started: number } {
  return {
    started: 0,
    async status() {
      return statuses.shift() ?? "completed";
    },
    async startRecording() {
      this.started++;
      return "RE1";
    },
    async isRecordingReady() {
      return true;
    },
  };
}
const noWait = async () => {};

describe("recordCall", () => {
  it("starts recording once the call is answered and returns it after hang-up", async () => {
    const recorder = fakeRecorder(["queued", "ringing", "in-progress", "in-progress", "completed"]);
    await expect(recordCall(recorder, "CA1", noWait)).resolves.toBe("RE1");
    expect(recorder.started).toBe(1);
  });

  it("reports an unanswered call instead of recording it", async () => {
    const recorder = fakeRecorder(["ringing", "no-answer"]);
    await expect(recordCall(recorder, "CA1", noWait)).rejects.toThrow(/no-answer/);
    expect(recorder.started).toBe(0);
  });
});

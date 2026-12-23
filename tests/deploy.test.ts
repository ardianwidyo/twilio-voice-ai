import { describe, expect, it } from "vitest";
import { configWarnings, loadConfig } from "../src/config.js";
import { pointNumberAtServer, type NumberDirectory } from "../scripts/lib/webhook.js";
import { testConfig } from "./helpers.js";

describe("loadConfig", () => {
  it("falls back to RENDER_EXTERNAL_URL when PUBLIC_BASE_URL is unset", () => {
    const config = loadConfig({ RENDER_EXTERNAL_URL: "https://dispatchline.onrender.com" });
    expect(config.PUBLIC_BASE_URL).toBe("https://dispatchline.onrender.com");
    expect(configWarnings(config).join(" ")).not.toContain("PUBLIC_BASE_URL");
  });

  it("prefers explicit PUBLIC_BASE_URL over RENDER_EXTERNAL_URL", () => {
    const config = loadConfig({
      PUBLIC_BASE_URL: "https://custom.example.com",
      RENDER_EXTERNAL_URL: "https://dispatchline.onrender.com",
    });
    expect(config.PUBLIC_BASE_URL).toBe("https://custom.example.com");
  });

  it("falls back to Hugging Face SPACE_HOST when PUBLIC_BASE_URL is unset", () => {
    const config = loadConfig({ SPACE_HOST: "user-dispatchline.hf.space" });
    expect(config.PUBLIC_BASE_URL).toBe("https://user-dispatchline.hf.space");
    expect(configWarnings(config).join(" ")).not.toContain("PUBLIC_BASE_URL");
  });

  it("prefers explicit PUBLIC_BASE_URL over SPACE_HOST", () => {
    const config = loadConfig({
      PUBLIC_BASE_URL: "https://custom.example.com",
      SPACE_HOST: "user-dispatchline.hf.space",
    });
    expect(config.PUBLIC_BASE_URL).toBe("https://custom.example.com");
  });
});

describe("configWarnings", () => {
  it("returns no warnings for a complete production config", () => {
    const config = testConfig({
      TWILIO_VALIDATE_SIGNATURE: "true",
      TWILIO_AUTH_TOKEN: "secret",
      AGENT_PERSONA: "dispatchline",
      HUMAN_FALLBACK_NUMBER: "+15550009999",
    });
    expect(configWarnings(config)).toEqual([]);
  });

  it("warns when signature validation is on but the auth token is missing", () => {
    const config = testConfig({ TWILIO_VALIDATE_SIGNATURE: "true" });
    expect(configWarnings(config).join(" ")).toContain("TWILIO_AUTH_TOKEN");
  });

  it("warns when PUBLIC_BASE_URL is missing", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "" });
    expect(configWarnings(config).join(" ")).toContain("PUBLIC_BASE_URL");
  });

  it("warns when dispatchline has no human fallback number for emergencies", () => {
    const config = testConfig({ AGENT_PERSONA: "dispatchline" });
    expect(configWarnings(config).join(" ")).toContain("HUMAN_FALLBACK_NUMBER");
  });

  it("warns when the backup-model stall limit is not below the LLM timeout", () => {
    const config = testConfig({ LLM_FALLBACK_MODELS: "backup", LLM_FALLBACK_AFTER_MS: "8000", LLM_TIMEOUT_MS: "8000" });
    expect(configWarnings(config).join(" ")).toContain("LLM_FALLBACK_AFTER_MS");
  });

  it("does not warn about the stall limit when no backup models are set", () => {
    const config = testConfig({ LLM_FALLBACK_AFTER_MS: "9000", LLM_TIMEOUT_MS: "8000" });
    expect(configWarnings(config).join(" ")).not.toContain("LLM_FALLBACK_AFTER_MS");
  });
});

describe("pointNumberAtServer", () => {
  function fakeDirectory(numbers: Record<string, string>) {
    const updates: Array<{ sid: string; url: string }> = [];
    const dir: NumberDirectory = {
      findSid: async (phoneNumber) => numbers[phoneNumber],
      setVoiceUrl: async (sid, url) => {
        updates.push({ sid, url });
      },
    };
    return { dir, updates };
  }

  it("sets the number's voice webhook to <base>/voice", async () => {
    const { dir, updates } = fakeDirectory({ "+15551234567": "PN123" });
    const result = await pointNumberAtServer(dir, "+15551234567", "https://dispatchline-abc.a.run.app/");
    expect(result).toEqual({ sid: "PN123", voiceUrl: "https://dispatchline-abc.a.run.app/voice" });
    expect(updates).toEqual([{ sid: "PN123", url: "https://dispatchline-abc.a.run.app/voice" }]);
  });

  it("rejects a non-E.164 phone number", async () => {
    const { dir } = fakeDirectory({});
    await expect(pointNumberAtServer(dir, "5551234567", "https://x.app")).rejects.toThrow("E.164");
  });

  it("rejects a non-https base URL", async () => {
    const { dir } = fakeDirectory({ "+15551234567": "PN123" });
    await expect(pointNumberAtServer(dir, "+15551234567", "http://x.app")).rejects.toThrow("https");
  });

  it("fails clearly when the number is not in the Twilio account", async () => {
    const { dir } = fakeDirectory({});
    await expect(pointNumberAtServer(dir, "+15551234567", "https://x.app")).rejects.toThrow("not found");
  });
});

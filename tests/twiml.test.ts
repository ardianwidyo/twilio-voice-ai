import { describe, expect, it } from "vitest";
import { conversationRelayTwiml } from "../src/twiml.js";
import { PERSONAS } from "../src/agent/personas.js";
import { testConfig } from "./helpers.js";

const BASE_URL = "https://example.ngrok.app";

describe("conversationRelayTwiml speech hints", () => {
  it("sends the persona's roadside vocabulary as transcription hints", () => {
    const twiml = conversationRelayTwiml(testConfig(), PERSONAS.dispatchline!, BASE_URL);

    expect(twiml).toMatch(/hints="[^"]*flat tire[^"]*"/);
    expect(twiml).toMatch(/hints="[^"]*lockout[^"]*"/);
  });

  it("lets CR_HINTS override the persona's hints", () => {
    const config = testConfig({ CR_HINTS: "jump start, tow truck" });

    const twiml = conversationRelayTwiml(config, PERSONAS.dispatchline!, BASE_URL);

    expect(twiml).toContain('hints="jump start, tow truck"');
  });

  it("omits hints when the persona has none and CR_HINTS is unset", () => {
    const twiml = conversationRelayTwiml(testConfig(), PERSONAS.default!, BASE_URL);

    expect(twiml).not.toContain("hints=");
  });
});

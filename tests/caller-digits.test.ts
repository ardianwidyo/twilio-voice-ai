import { describe, expect, it } from "vitest";
import { wasGivenByCaller } from "../src/agent/caller-digits.js";

describe("wasGivenByCaller", () => {
  it.each([
    ["spoken as one number", "The ZIP code is 94107.", "94107"],
    ["spoken digit by digit", "it's 9 4 1 0 7", "94107"],
    ["spoken as words with oh", "nine four one oh seven", "94107"],
    ["typed on the keypad", '[The caller entered keypad digits "60614"]', "60614"],
    ["across several caller turns", "flat tire on I-95\nZIP is 94107", "94107"],
  ])("accepts a ZIP %s", (_, callerText, zip) => {
    expect(wasGivenByCaller(zip, callerText)).toBe(true);
  });

  it.each([
    ["never mentioned", "dead battery on Oak Avenue", "90210"],
    ["only an example-looking number elsewhere", "I'm near exit 42 on I-95", "94107"],
    ["glued from separate numbers", "I-95 exit 42", "95421"],
    ["empty caller text", "", "94107"],
  ])("rejects a ZIP %s", (_, callerText, zip) => {
    expect(wasGivenByCaller(zip, callerText)).toBe(false);
  });
});

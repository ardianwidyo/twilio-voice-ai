/**
 * Point your Twilio number's voice webhook at the running server.
 *
 *   npm run twilio:webhook                                  # uses PUBLIC_BASE_URL from .env
 *   npm run twilio:webhook -- https://dispatchline-xyz.a.run.app
 */
import "dotenv/config";
import twilio from "twilio";
import { pointNumberAtServer, twilioDirectory } from "./lib/webhook.js";

const baseUrl = process.argv[2] ?? process.env.PUBLIC_BASE_URL;
const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_AUTH_TOKEN: authToken, TWILIO_PHONE_NUMBER: phoneNumber } = process.env;

if (!baseUrl || !accountSid || !authToken || !phoneNumber) {
  console.error(
    "Usage: npm run twilio:webhook -- [https://<public-url>]\n" +
      "Needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER and PUBLIC_BASE_URL (or the URL argument).",
  );
  process.exit(1);
}

try {
  const result = await pointNumberAtServer(twilioDirectory(twilio(accountSid, authToken)), phoneNumber, baseUrl);
  console.log(`Voice webhook for ${phoneNumber} (${result.sid}) → POST ${result.voiceUrl}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

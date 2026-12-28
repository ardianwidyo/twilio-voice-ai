/**
 * The live hotline calls your phone and the call is recorded for the demo video. You only pick up.
 *
 *   npm run demo:record -- +6281234567890            new-caller call (same flow as dialing in)
 *   npm run demo:record -- +6281234567890 DL-1004    ETA callback for that ticket
 *
 * Saves a stereo WAV (caller and agent on separate channels) to demo/, which git ignores.
 */
import "dotenv/config";
import fs from "node:fs/promises";
import twilio from "twilio";
import { demoRequestBody, liveBaseUrl, recordCall, type CallRecorder } from "./lib/demo-call.js";

const OUT_DIR = "demo";
const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: auth, TWILIO_PHONE_NUMBER: from, OUTBOUND_CALL_TOKEN: code } = process.env;

async function main(): Promise<void> {
  const [to, ticketId] = process.argv.slice(2);
  if (!to) throw new Error("Usage: npm run demo:record -- +<your phone> [DL-XXXX]");
  if (!sid || !auth || !from || !code) {
    throw new Error("TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER and OUTBOUND_CALL_TOKEN must be set in .env");
  }
  const body = demoRequestBody(to, ticketId);
  const client = twilio(sid, auth);
  const [number] = await client.incomingPhoneNumbers.list({ phoneNumber: from, limit: 1 });

  const res = await fetch(`${liveBaseUrl(number?.voiceUrl)}/calls/outbound`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${code}` },
    body: JSON.stringify(body),
  });
  const reply = (await res.json()) as { callSid?: string; error?: string };
  if (!res.ok || !reply.callSid) throw new Error(`The server refused the call (${res.status}): ${reply.error ?? "no call SID"}`);
  console.log(`Calling ${to}. Pick up; recording starts when you answer.`);

  const recorder: CallRecorder = {
    status: async (callSid) => (await client.calls(callSid).fetch()).status,
    startRecording: async (callSid) => (await client.calls(callSid).recordings.create({ recordingChannels: "dual" })).sid,
    isRecordingReady: async (recordingSid) => (await client.recordings(recordingSid).fetch()).status === "completed",
  };
  const recordingSid = await recordCall(recorder, reply.callSid);

  const audio = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Recordings/${recordingSid}.wav?RequestedChannels=2`,
    { headers: { authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString("base64")}` } },
  );
  if (!audio.ok) throw new Error(`Downloading recording ${recordingSid} failed (${audio.status}).`);
  await fs.mkdir(OUT_DIR, { recursive: true });
  const file = `${OUT_DIR}/${new Date().toISOString().replace(/[:.]/g, "-")}-${ticketId ? "callback" : "triage"}.wav`;
  await fs.writeFile(file, Buffer.from(await audio.arrayBuffer()));
  console.log(`Saved ${file} (call ${reply.callSid})`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

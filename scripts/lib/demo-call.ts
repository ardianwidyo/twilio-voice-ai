import { setTimeout as sleep } from "node:timers/promises";

const E164 = /^\+[1-9]\d{6,14}$/;
const TICKET = /^DL-\d{4}$/i;
const POLL_MS = 1000;
/** Ringing time plus the 10 minute limit of one call. */
const MAX_POLLS = 720;
const MAX_READY_POLLS = 60;
const OVER = new Set(["completed", "busy", "failed", "no-answer", "canceled"]);

/** The Twilio REST operations needed to record a call (fakeable in tests). */
export interface CallRecorder {
  status(callSid: string): Promise<string>;
  startRecording(callSid: string): Promise<string>;
  isRecordingReady(recordingSid: string): Promise<boolean>;
}

/** Body for POST /calls/outbound: a new-caller call, or an ETA callback when a ticket is given. */
export function demoRequestBody(to: string, ticketId?: string): { to: string; mode?: "inbound_triage"; ticketId?: string } {
  if (!E164.test(to)) throw new Error(`"${to}" must be in E.164 format, e.g. +6281234567890`);
  if (!ticketId) return { to, mode: "inbound_triage" };
  if (!TICKET.test(ticketId)) throw new Error(`"${ticketId}" must look like DL-1001`);
  return { to, ticketId: ticketId.toUpperCase() };
}

/** The live server is wherever the Twilio number points, whatever PUBLIC_BASE_URL says locally. */
export function liveBaseUrl(voiceUrl: string | undefined): string {
  const match = /^(https:\/\/[^/]+)\/voice$/.exec(voiceUrl ?? "");
  if (!match?.[1]) throw new Error("The Twilio number does not point at an https://…/voice webhook. Run npm run twilio:webhook first.");
  return match[1];
}

/** Records the call from the moment it is answered; resolves with the recording SID after hang-up. */
export async function recordCall(
  recorder: CallRecorder,
  callSid: string,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<string> {
  let recordingSid: string | undefined;
  for (let i = 0; i < MAX_POLLS; i++) {
    const status = await recorder.status(callSid);
    if (OVER.has(status)) {
      if (!recordingSid) throw new Error(`Nothing was recorded: the call ended as "${status}".`);
      return waitUntilReady(recorder, recordingSid, wait);
    }
    if (status === "in-progress") recordingSid ??= await recorder.startRecording(callSid);
    await wait(POLL_MS);
  }
  throw new Error("The call did not end in time.");
}

async function waitUntilReady(recorder: CallRecorder, sid: string, wait: (ms: number) => Promise<unknown>): Promise<string> {
  for (let i = 0; i < MAX_READY_POLLS; i++) {
    if (await recorder.isRecordingReady(sid)) return sid;
    await wait(POLL_MS);
  }
  throw new Error(`Recording ${sid} is not ready yet. Download it later from the Twilio Console.`);
}

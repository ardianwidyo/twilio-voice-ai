import type twilio from "twilio";

/** The two Twilio REST operations needed to repoint a phone number (fakeable in tests). */
export interface NumberDirectory {
  findSid(phoneNumber: string): Promise<string | undefined>;
  setVoiceUrl(sid: string, voiceUrl: string): Promise<void>;
}

export interface WebhookResult {
  sid: string;
  voiceUrl: string;
}

const E164 = /^\+[1-9]\d{6,14}$/;

export function twilioDirectory(client: twilio.Twilio): NumberDirectory {
  return {
    async findSid(phoneNumber) {
      const [match] = await client.incomingPhoneNumbers.list({ phoneNumber, limit: 1 });
      return match?.sid;
    },
    async setVoiceUrl(sid, voiceUrl) {
      await client.incomingPhoneNumbers(sid).update({ voiceUrl, voiceMethod: "POST" });
    },
  };
}

/** Point the number's "A call comes in" webhook at `<baseUrl>/voice`. */
export async function pointNumberAtServer(
  dir: NumberDirectory,
  phoneNumber: string,
  baseUrl: string,
): Promise<WebhookResult> {
  if (!E164.test(phoneNumber)) {
    throw new Error(`TWILIO_PHONE_NUMBER "${phoneNumber}" must be in E.164 format, e.g. +14155550123`);
  }
  if (!baseUrl.startsWith("https://")) {
    throw new Error(`Base URL "${baseUrl}" must start with https:// (Twilio requires a public HTTPS URL)`);
  }
  const sid = await dir.findSid(phoneNumber);
  if (!sid) throw new Error(`Phone number ${phoneNumber} was not found in this Twilio account`);

  const voiceUrl = `${baseUrl.replace(/\/+$/, "")}/voice`;
  await dir.setVoiceUrl(sid, voiceUrl);
  return { sid, voiceUrl };
}

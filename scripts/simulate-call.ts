/**
 * Talk to the agent from your terminal, without a phone or Twilio account.
 * It plays the role of Twilio ConversationRelay over the same WebSocket.
 *
 *   npm run dev            # in one terminal
 *   npm run simulate       # in another
 *
 * Type what the caller says. Commands: /int (barge in), /dtmf <digit>, /quit
 */
import readline from "node:readline";
import WebSocket from "ws";

const url = process.argv[2] ?? `ws://localhost:${process.env.PORT ?? 8080}/relay`;
const ws = new WebSocket(url);
// Created after the socket opens so piped input is not consumed too early.
let rl: readline.Interface;

let lastSpoken = "";
let speaking = false;

ws.on("open", async () => {
  console.log(`Connected to ${url}\n(Agent greeting is played by Twilio from TwiML, not over the socket.)\n`);
  ws.send(
    JSON.stringify({
      type: "setup",
      sessionId: "VX_sim",
      callSid: "CA_sim",
      from: "+15550001111",
      to: "+15550002222",
      direction: "inbound",
      customParameters: {},
    }),
  );

  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.setPrompt("caller> ");
  rl.prompt();
  for await (const raw of rl) {
    const line = raw.trim();
    if (!line) {
      rl.prompt();
      continue;
    }
    if (line === "/quit") break;
    if (line === "/int") {
      ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: lastSpoken.slice(0, 40), durationUntilInterruptMs: 800 }));
      continue;
    }
    if (line.startsWith("/dtmf ")) {
      ws.send(JSON.stringify({ type: "dtmf", digit: line.slice(6, 7) }));
      if (!process.stdin.isTTY) await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    lastSpoken = "";
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: line, lang: "en-US", last: true }));
    // Give the agent a moment so piped input reads like a conversation.
    if (!process.stdin.isTTY) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!process.stdin.isTTY) await new Promise((r) => setTimeout(r, 2000));
  ws.close();
  process.exit(0);
});

ws.on("message", (raw) => {
  const msg = JSON.parse(raw.toString()) as { type: string; token?: string; last?: boolean; handoffData?: string };
  if (msg.type === "text") {
    if (!speaking && msg.token) {
      process.stdout.write("\nagent> ");
      speaking = true;
    }
    process.stdout.write(msg.token ?? "");
    lastSpoken += msg.token ?? "";
    if (msg.last) {
      process.stdout.write("\n");
      speaking = false;
      rl?.prompt();
    }
  } else if (msg.type === "end") {
    console.log(`\n[agent ended the session] handoffData=${msg.handoffData}`);
    process.exit(0);
  } else {
    console.log(`\n[${msg.type}]`, msg);
  }
});

ws.on("error", (err) => {
  console.error(`Cannot connect to ${url}: ${err.message}. Is "npm run dev" running?`);
  process.exit(1);
});

# Devpost submission draft — DispatchLine

Paste-ready text for the Devpost project page. Fill the remaining placeholders before the deadline
(25 Jan 2027, 5 PM PT): **YouTube video link** and, in the private testing instructions, the **access code**.

---

## Project name

DispatchLine

## Elevator pitch (≤ 200 characters)

A phone line for stranded drivers: an AI dispatcher checks you are safe, takes your breakdown by voice or keypad, sends the nearest tow unit with an ETA, and hands emergencies to a human.

## Track

Track 1 — The Voice AI Agent

## Try it out

- Phone number: +1 915 350 6814
- Judge callback page: https://br-round-leaf-blnhaeyq-dispatchline.compute.c-17.us-east-1.aws.neon.tech/try
- GitHub: https://github.com/ardianwidyo/twilio-voice-ai
- Demo video: *(YouTube link, fill in)*

---

## About the project

### Inspiration

When your car breaks down on a highway you are stressed, it is loud, and you may be standing next
to traffic. Roadside assistance hotlines still make you wait on hold or press through menus before
anyone asks the one question that matters first: *are you safe?* We wanted a hotline that answers
instantly, asks about safety before anything else, and gets help moving in under two minutes.

### What it does

DispatchLine is a roadside assistance dispatcher you can call.

- **Safety first.** The first thing it asks is whether everyone is away from traffic. If someone is
  hurt, there was a crash, or the caller is still in a live lane (or presses `9`), it advises
  calling 911 and transfers the call to a human dispatcher right away.
- **Takes the breakdown naturally.** Flat tire, dead battery, mechanical breakdown, out of fuel or
  lockout; vehicle color and model; location. The caller can say their ZIP code or type it on the
  keypad when the road is too loud.
- **Dispatches for real.** It finds the nearest matching unit (tow truck, service van), tells the
  caller the driver's name and ETA, and after the caller confirms, creates a ticket and reads the
  ticket ID back clearly.
- **Handles corrections.** Callers can interrupt mid-sentence ("wait, it's Elm Avenue, not Oak"):
  it stops talking, adopts the correction without repeating itself, and updates the ticket.
- **Status and callbacks.** A caller who rings back can ask for their ticket status and is found by
  phone number. An outbound call trigger phones the caller with an ETA update.
- **Never leaves dead air.** A short filler line plays while a lookup runs, silent callers are gently
  checked on before a polite goodbye, and if the AI model stalls the caller hears a calm line
  instead of silence.

### How we built it

- **Twilio Voice + ConversationRelay** handle the phone call, speech-to-text and text-to-speech.
  Our Fastify server answers the webhook with TwiML and talks to ConversationRelay over a WebSocket.
- **Streaming end to end.** LLM tokens are streamed straight into ConversationRelay, so the caller
  hears the start of a reply while the rest is still being generated. Barge-in (`interrupt`) aborts
  generation immediately and trims the conversation history to what the caller actually heard.
- **Gemini** (`gemini-3.5-flash-lite`) drives the conversation with tool calling. The LLM layer is
  provider-neutral, with adapters for Gemini, Claude, DeepSeek and OpenAI-compatible APIs.
- **Agent tools** for fleet lookup, ticket creation, updates, status lookup, human transfer and
  ending the call. Lookups are local and take under 10 ms.
- **Keypad input**: DTMF digits are buffered into a 5-digit ZIP code; single digits work as quick
  answers (`1` = safe, `9` = emergency).
- **TypeScript, Node 22, Vitest.** 100+ offline tests drive whole calls with scripted model
  responses, plus a rehearsal harness (`npm run rehearse`) that plays eight demo calls against the
  real model and checks which tools it called and what it said.
- Built spec-first with GitHub Spec Kit (`specs/001-dispatchline`, `specs/002-call-quality`).

### Challenges we ran into

- **The model invented ZIP codes.** In rehearsal, Gemini sometimes dispatched to a ZIP the caller
  never gave, copied from an example. Prompting alone did not stop it, so the dispatch tools now
  refuse any ZIP that does not appear in what the caller said or typed (including spoken digit
  words like "nine four one oh seven"), and tell the model to ask instead.
- **Safety cannot depend on the model's mood.** About one run in five, the model said "I'm
  transferring you" without actually transferring, and sometimes forgot the 911 advice. Both are now
  enforced in code: every emergency transfer includes the 911 advice, and a promised transfer that
  was not carried out triggers a reminder to the model.
- **Free-tier latency and quotas.** The free Gemini tier allows a few requests per minute per model
  and sometimes takes many seconds to answer. We added backup models: on a rate-limit error the next
  model answers at once, and when a model is silent for 2.5 seconds a backup is started alongside it
  and the first answer wins. We measured each variant against the real model before keeping it.
- **Turn-taking details.** Not repeating a sentence the caller cut off, not playing a "one moment"
  filler before a lookup that is about to be refused, and not hanging up on a caller who speaks
  just as the silence timeout fires.

### Accomplishments that we're proud of

- The emergency path is guaranteed by code, not by prompt: 911 advice and a real human transfer on
  every emergency.
- A dispatch can only go to a location the caller actually gave.
- A real-model rehearsal harness that caught the ZIP, emergency and rate-limit bugs above without a
  single phone call.

### What we learned

- For voice, *what the caller hears* is the source of truth: conversation history has to be trimmed
  to the audio that was actually played before an interruption.
- Safety-critical behavior belongs in deterministic code around the model; the model decides the
  conversation, the code guarantees the rules.
- Measure with the real model. Our first fix for slow responses (cutting off a stalled model and
  switching) made calls worse; only testing against live Gemini showed it.

### What's next for DispatchLine

- Real fleet and location data (live GPS of tow units, address geocoding instead of ZIP codes).
- SMS confirmation with the ticket ID and a live tracking link.
- Spanish and other languages through ConversationRelay's language switching.
- Persistent ticket storage and an operator dashboard for human dispatchers.

---

## Additional info (for judges, not public)

**Working demo URL:** https://br-round-leaf-blnhaeyq-dispatchline.compute.c-17.us-east-1.aws.neon.tech/try

**Testing instructions:**

> Call +1 915 350 6814 and say you are stranded, e.g. "I have a flat tire on I-95 near exit 42".
> Or open https://br-round-leaf-blnhaeyq-dispatchline.compute.c-17.us-east-1.aws.neon.tech/try, enter your phone number with country code and the access
> code `<OUTBOUND_CALL_TOKEN>`, and press **Call me**: DispatchLine calls you within seconds
> (up to 10 calls per hour). Worth trying: type your ZIP on the keypad, interrupt to correct your
> location, stay silent, or say someone is hurt (or press 9) to hear the 911 advice and human handoff.

**How the project meets the technology requirement:**

> Twilio Programmable Voice: the phone number's incoming-call webhook (POST /voice) returns TwiML,
> and the Calls API places outbound ETA callback calls (POST /calls/outbound). Every webhook is
> checked with X-Twilio-Signature.
>
> Twilio ConversationRelay: the TwiML `<Connect><ConversationRelay>` hands the call to our WebSocket
> server. ConversationRelay does speech-to-text and text-to-speech; our server receives setup,
> prompt, dtmf and interrupt messages, streams LLM tokens back as text messages, and ends the
> session with handoffData.
>
> Twilio `<Dial>`: when the session ends with an emergency handoff, the action URL returns TwiML
> that dials a live human dispatcher.

**Architectural diagram:** upload `docs/architecture.svg`.

## Built with

twilio, conversationrelay, twilio-voice, gemini, typescript, node.js, fastify, websockets, zod,
vitest, neon, postgresql

## Built during the submission period

The whole repository was created after the submission period opened (1 Dec 2026); every commit is
in `git log`. See "Built during the submission period" in the README for the list.

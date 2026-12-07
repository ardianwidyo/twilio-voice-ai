# Feature Specification: DispatchLine — AI Roadside Assistance Dispatcher

**Feature Branch**: `001-dispatchline`

**Created**: 2026-12-07

**Status**: Draft

**Input**: User description: "Build DispatchLine, an AI roadside assistance dispatcher on this ConversationRelay foundation. Target caller: stranded motorists (flat tire, dead battery, breakdown, out of fuel, lockout). Problem: slow, frustrating phone trees during stressful roadside breakdowns. A successful call: verifies caller safety, captures issue + location (voice or 5-digit ZIP via DTMF keypad), checks nearest tow/service unit availability, creates a dispatch ticket with real-time ETA, supports ticket status lookup and outbound ETA update callbacks, and confirms the ticket ID. Must handle: interruptions (barge-in when correcting location), unclear speech, keypad input (ZIP code / safety confirmation), immediate handoff to a human for medical/injury emergencies, and a clean goodbye. Track: 1. Call language: en-US."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Rapid Roadside Triage and Service Dispatch (Priority: P1)

A stranded motorist calls the DispatchLine hotline in English after experiencing a roadside breakdown (flat tire, dead battery, engine breakdown, out of fuel, or vehicle lockout). The voice dispatcher greets them calmly, confirms they are in a safe location, collects the vehicle issue, vehicle description, and roadside location, checks the nearest available service unit, creates a dispatch ticket, and speaks back the ticket number and estimated arrival time in short, natural spoken sentences.

**Why this priority**: This is the core end-to-end value proposition and the primary live-call journey demonstrated to judges. Without reliable triage, unit matching, and ticket confirmation, the hotline cannot solve the caller's problem.

**Independent Test**: Can be fully tested by placing a single inbound call describing a flat tire and highway location, confirming the dispatcher checks safety, gathers required details one question at a time, announces an available unit ETA, creates a ticket, and reads back a clear ticket ID before ending cleanly.

**Acceptance Scenarios**:

1. **Given** a stranded driver dials DispatchLine for a dead battery, **When** the call connects, **Then** the dispatcher greets the caller concisely and immediately checks whether everyone is safe and out of moving traffic before asking vehicle details.
2. **Given** the caller confirms they are safe and provides their issue (e.g., flat tire), vehicle description (e.g., silver Honda Civic), and location (e.g., highway/street and 5-digit ZIP code), **When** the dispatcher checks nearby service units, **Then** the dispatcher informs the caller of the nearest matching unit type (e.g., roadside service van or flatbed tow truck) and estimated arrival time in minutes.
3. **Given** an available service unit is found and the caller confirms they want dispatch, **When** the ticket is created, **Then** the dispatcher speaks a short, memorable ticket identifier (e.g., "DL-1042"), repeats the estimated arrival time, and asks if the caller needs anything else before saying a polite goodbye and ending the call.

---

### User Story 2 - Natural Interruption (Barge-In) and Keypad Quick Entry (Priority: P2)

A stressed caller on a noisy roadside interrupts the dispatcher mid-sentence to correct their location or exit number, or uses their phone keypad to enter a 5-digit ZIP code or confirm safety when road noise makes speech difficult.

**Why this priority**: Real roadside calls happen next to traffic noise and under stress. Handling mid-sentence corrections and keypad digits smoothly is what makes the call feel genuinely natural rather than robotic.

**Independent Test**: Can be tested by interrupting the dispatcher mid-response with a corrected highway exit and entering a 5-digit ZIP code on the keypad, verifying the dispatcher immediately stops speaking, adopts the corrected details without repeating cut-off text, and uses the keypad ZIP code for unit lookup.

**Acceptance Scenarios**:

1. **Given** the dispatcher is speaking a confirmation or ETA, **When** the caller interrupts mid-sentence to correct their location (e.g., "Wait, I'm actually at Exit 42, not Exit 24"), **Then** the dispatcher stops talking immediately, acknowledges only the updated location, and recalculates the nearest service unit without repeating the interrupted sentence.
2. **Given** the dispatcher asks for a 5-digit ZIP code (or offers keypad entry due to background noise), **When** the caller enters five digits on their phone keypad, **Then** the dispatcher reads back the ZIP code naturally to confirm and uses it to look up the nearest service unit.
3. **Given** the caller presses a single keypad digit to confirm safety during triage (e.g., pressing 1 for safe, 9 for emergency), **When** the digit is received, **Then** the dispatcher responds to the confirmation or triggers immediate human escalation accordingly.

---

### User Story 3 - Ticket Status Lookup and Outbound ETA Update Callbacks (Priority: P3)

A driver who already has a dispatch ticket either calls back to check their tow truck's updated status or receives an automated outbound callback from DispatchLine notifying them of their approaching service unit and allowing them to ask quick follow-up questions.

**Why this priority**: Demonstrates two-way operational usefulness and directly fulfills the requirement that callers and evaluators can experience both inbound calls and triggered outbound calls.

**Independent Test**: Can be tested by (a) calling inbound and asking for the status of an existing ticket ID or caller phone number, and (b) triggering an outbound status-update call to a phone number and verifying the dispatcher announces the active ticket status and answers a follow-up question.

**Acceptance Scenarios**:

1. **Given** an active dispatch ticket exists for a caller, **When** the caller dials in and asks for an update (providing their ticket ID by voice/keypad or matching their caller phone number), **Then** the dispatcher retrieves the ticket and announces the current status (e.g., dispatched, en route, arriving soon), driver unit name, and remaining ETA.
2. **Given** an outbound ETA update call is triggered for a phone number, **When** the recipient answers, **Then** the dispatcher identifies itself as DispatchLine, delivers a concise status update (unit assigned and remaining minutes), asks if the caller is still in the same spot, and handles any reply or clean goodbye.
3. **Given** a caller looks up a ticket ID that does not exist, **When** the lookup completes, **Then** the dispatcher politely informs the caller the ticket was not found and offers to check by phone number or open a new roadside dispatch request.

---

### User Story 4 - Immediate Emergency Escalation and Resilient Error Handling (Priority: P4)

When a caller reports injuries, an active collision, a medical emergency, or an unsafe traffic hazard, or explicitly requests a human agent, DispatchLine immediately transfers them to a human dispatcher. When speech is garbled, silent, or a service lookup fails, the dispatcher recovers calmly without dropping the call.

**Why this priority**: Safety-critical triage and graceful failure recovery are non-negotiable for a roadside hotline and heavily evaluated under conversational design.

**Independent Test**: Can be tested by stating "I was hit and my passenger is hurt" (or "transfer me to a human"), verifying immediate handoff announcement and transfer, and by sending unclear/silent turns to verify polite reprompting without disconnection.

**Acceptance Scenarios**:

1. **Given** a caller mentions an injury, medical emergency, fire, or being stuck in an active lane of traffic, **When** the dispatcher detects the emergency, **Then** the dispatcher advises calling emergency services (911) if life-threatening, states clearly that it is transferring them to a live emergency dispatcher, and initiates the transfer immediately without asking routine vehicle questions.
2. **Given** a caller explicitly asks to speak to a human representative at any point, **When** the request is understood, **Then** the dispatcher confirms the transfer in one short sentence and hands off the call.
3. **Given** the caller's audio is unclear or there is prolonged silence, **When** the turn completes with no understandable speech, **Then** the dispatcher asks the caller to repeat once calmly (or offer keypad input for ZIP code) without hanging up or repeating long instructions.
4. **Given** an unexpected lookup error occurs while checking service units, **When** the error happens, **Then** the dispatcher apologizes briefly, keeps the call alive, and offers either to retry or transfer to a human dispatcher.

---

### Edge Cases

- **No units immediately available in a ZIP code**: Dispatcher informs the caller honestly of high demand, provides an extended estimated wait window, still creates a priority ticket, and offers transfer to a human coordinator.
- **Invalid or incomplete keypad ZIP code** (fewer or more than 5 digits): Dispatcher politely notes the incomplete code and asks the caller to re-enter the 5 digits or speak their city and highway exit.
- **Caller changes issue mid-call** (e.g., initially says dead battery, then realizes the starter/engine won't crank and needs a flatbed tow): Dispatcher updates the issue type and re-checks the appropriate unit type (flatbed tow instead of jump-start van) before finalizing the ticket.
- **Duplicate dispatch request from the same caller**: If an active open ticket already exists for the caller's phone number, the dispatcher mentions the existing ticket and asks whether they want an update on it or need to create a separate request.
- **Human fallback number not configured**: If a transfer is requested when no human fallback destination is available, the dispatcher apologizes clearly, explains that live agents are currently unavailable, and advises dialing 911 for emergencies.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The hotline MUST conduct all voice interactions in clear, natural English (`en-US`), limiting each spoken reply to 1–3 short sentences, using plain spoken language (no formatting symbols, lists, or robotic phrasing), and asking only one question per turn.
- **FR-002**: On every new roadside assistance request, the dispatcher MUST verify caller safety first before collecting vehicle and location details.
- **FR-003**: The dispatcher MUST support triage for five standard roadside service types: flat tire, dead battery / jump-start, mechanical breakdown / tow, out of fuel, and vehicle lockout.
- **FR-004**: The dispatcher MUST capture the caller's service type, location (roadway/landmark and/or 5-digit ZIP code), and basic vehicle description (color and make/model) before creating a dispatch ticket.
- **FR-005**: The dispatcher MUST allow callers to provide a 5-digit ZIP code or safety/emergency confirmation via phone keypad (DTMF) as an alternative or supplement to speech.
- **FR-006**: The dispatcher MUST check nearby service unit availability based on the caller's ZIP code/location and service type, returning a matching unit type, unit identifier, and estimated arrival time (ETA) in minutes.
- **FR-007**: The dispatcher MUST create a persistent in-session/server-stored dispatch ticket with a unique, easy-to-speak ticket ID (format `DL-XXXX`), storing service type, location, ZIP code, vehicle description, assigned unit, ETA, status, and caller reference.
- **FR-008**: The dispatcher MUST support looking up an existing dispatch ticket's live status by ticket ID or caller phone number during an inbound call.
- **FR-009**: The system MUST support initiating an outbound status-update callback to a specified phone number that delivers an active dispatch update (or demo ETA update) and handles live caller responses.
- **FR-010**: The dispatcher MUST stop speaking immediately when the caller interrupts (barge-in) and incorporate any corrected information (such as a revised highway exit or issue type) into the next response without repeating the cut-off text.
- **FR-011**: The dispatcher MUST detect life-safety emergencies (injuries, collisions, fire, unsafe active traffic lane) or explicit requests for a human, announce the handoff concisely, and transfer the call to a human dispatcher.
- **FR-012**: The dispatcher MUST handle unclear speech, silence, or temporary lookup failures with calm, brief recovery prompts and MUST NOT abruptly disconnect the caller.
- **FR-013**: When the caller indicates they are finished or confirmed after receiving their ticket or status update, the dispatcher MUST deliver a short, reassuring goodbye and end the call cleanly.
- **FR-014**: Caller personal details (such as full phone numbers) MUST be protected from unnecessary exposure in diagnostic records, keeping only what is needed for active ticket lookup and troubleshooting.

### Key Entities *(include if feature involves data)*

- **Dispatch Ticket**: Represents a single roadside assistance request. Key attributes: unique spoken ticket ID (`DL-XXXX`), caller phone reference, service type (flat tire, jump-start, tow, fuel delivery, lockout), location description, 5-digit ZIP code, vehicle description, safety status, assigned service unit, estimated arrival time (minutes), lifecycle status (`dispatched`, `en_route`, `arriving`, `completed`, `cancelled`), and timestamps.
- **Service Unit**: Represents an available roadside response vehicle matched to a region/ZIP prefix and service capability. Key attributes: unit ID (e.g., `Unit-14`), unit type (`roadside_van` or `flatbed_tow`), driver first name, covered service types, base ETA in minutes, and availability state.
- **Call Session Context**: Represents the live conversation state for a single inbound or outbound call, tracking collected triage fields, keypad digit buffer (for 5-digit ZIP codes), active ticket ID, and call mode (`inbound_triage` or `outbound_callback`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A stranded caller can complete full roadside triage and receive a confirmed dispatch ticket ID and ETA in under 2 minutes of total call time.
- **SC-002**: Spoken responses begin promptly after the caller finishes speaking (target under 1.5 seconds perceived response delay), keeping the conversation feeling natural and responsive.
- **SC-003**: 100% of simulated and live test calls covering the 4 core scenarios (P1 triage + dispatch, P2 barge-in + keypad ZIP, P3 status lookup + outbound callback, P4 emergency human handoff) complete without unhandled errors or dropped calls.
- **SC-004**: In 3 consecutive live phone calls executing the P1 demo journey, the dispatcher accurately captures the corrected location after a mid-sentence interruption and confirms a valid ticket ID matching the stored dispatch record.
- **SC-005**: The complete end-to-end demonstration (inbound triage with barge-in and keypad ZIP, ticket confirmation, and outbound ETA callback) fits comfortably within a 3-minute live demo recording.

## Demo Call Scenario (3-Minute Rough Script)

This rough script guides both live testing and the final hackathon demo video (< 3 minutes):

1. **Inbound Call — Triage & Safety Check (0:00–0:35)**
   - Caller dials DispatchLine.
   - *Agent*: "Hi, you've reached DispatchLine Roadside Assistance. First, are you and everyone with you in a safe spot away from traffic?"
   - *Caller*: "Yeah, I pulled onto the shoulder. I have a flat tire on my blue Toyota Camry near Interstate 95, Exit 24."
2. **Barge-In Correction + Keypad ZIP Entry (0:35–1:15)**
   - *Agent*: "Got it, a flat tire on a blue Toyota Camry near I-95 Exit 24. Can you tell me or type your five-digit ZIP code on your keypad so I can—" *(caller interrupts)*
   - *Caller*: "Wait, sorry, it's actually Exit 42, not 24!" *(then enters `94107` on keypad)*
   - *Agent*: *(stops immediately)* "Thanks for catching that—Exit 42, and I got ZIP code 9-4-1-0-7. Let me check the closest service van for you."
3. **Unit Match & Ticket Confirmation (1:15–1:50)**
   - *Agent*: "Roadside Van Unit 14 with driver Marcus is available and can reach you in about 18 minutes. Should I dispatch them now?"
   - *Caller*: "Yes, please send them."
   - *Agent*: "Done. Your dispatch ticket is D-L-1-0-4-2, and Marcus is on the way with an ETA of 18 minutes. Anything else I can help with?"
   - *Caller*: "No, that's all, thank you!"
   - *Agent*: "Stay safe—help is on the way. Goodbye." *(call ends cleanly)*
4. **Outbound ETA Callback Demo (1:50–2:35)**
   - Trigger outbound callback for ticket `DL-1042`.
   - *Agent*: "Hi, this is DispatchLine calling with a quick update on ticket D-L-1-0-4-2. Your roadside technician Marcus is now about 5 minutes away from Exit 42. Are you still in the same spot?"
   - *Caller*: "Yep, still here with my hazard lights on. Thanks!"
   - *Agent*: "Great, Marcus will spot you right away. Stay safe, goodbye."

## Assumptions

- **Coverage & Service Fleet Data**: For v1, service unit availability and ETA calculations use a fast, deterministic local fleet catalog indexed by ZIP code prefix rather than a paid third-party tow-dispatch API, ensuring zero external outage risk during judge evaluations.
- **Language Scope**: v1 operates exclusively in English (`en-US`) to maximize speech recognition/synthesis naturalness and evaluator accessibility.
- **Data Persistence**: Dispatch tickets are stored locally on the running server so status lookups and outbound callbacks work seamlessly across separate calls during a demo or judging session; long-term archival or billing integration is out of scope for v1.
- **Emergency Disclaimer**: DispatchLine is a roadside assistance dispatcher, not a replacement for 911; life-threatening emergencies always prompt the caller to contact 911 while initiating immediate human transfer when configured.
- **Authentication**: Inbound callers do not require prior account registration or login; caller phone number and ticket ID are sufficient to create and look up dispatch tickets.

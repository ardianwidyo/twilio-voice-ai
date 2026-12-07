# Interface Contracts: DispatchLine

**Feature**: `001-dispatchline`  
**Date**: 2026-12-07

## 1. HTTP Endpoints (`src/server.ts`)

### `POST /voice`
Twilio webhook for both inbound calls and outbound callback legs.
- **Auth**: Verified via `X-Twilio-Signature` when `TWILIO_VALIDATE_SIGNATURE=true`.
- **Optional Query Parameters**:
  - `mode`: `"inbound_triage"` (default) | `"outbound_callback"`
  - `ticketId`: Optional `DL-XXXX` ticket ID for outbound callbacks
- **Response** (`200 OK`, `text/xml`):
  - Returns `<Response><Connect action=".../voice/handoff"><ConversationRelay ...>`
  - When `mode=outbound_callback`:
    - Sets `welcomeGreeting` to a concise outbound ETA update (referencing the ticket's unit, driver, location, and ETA if found, or a generic DispatchLine callback update if no ticket ID is supplied).
    - Emits `<Parameter name="mode" value="outbound_callback" />`, `<Parameter name="greeting" value="..." />`, and (if present) `<Parameter name="ticketId" value="DL-XXXX" />` inside `<ConversationRelay>`.

### `POST /calls/outbound`
Triggers an outbound call to a judge or stranded caller's phone.
- **Auth**: `Authorization: Bearer <OUTBOUND_CALL_TOKEN>`
- **Request Body** (`application/json`):
  ```json
  {
    "to": "+14155550123",
    "ticketId": "DL-1001",
    "mode": "outbound_callback"
  }
  ```
  - `to` (required): E.164 phone number (`^\+[1-9]\d{6,14}$`)
  - `ticketId` (optional): Existing ticket ID (`^DL-\d{4}$`). If omitted, server checks for the most recent active ticket for `to`, or runs a demo ETA update greeting.
  - `mode` (optional): Defaults to `"outbound_callback"` when `AGENT_PERSONA=dispatchline`, or standard inbound greeting otherwise.
- **Response** (`200 OK`, `application/json`):
  ```json
  { "callSid": "CAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "ticketId": "DL-1001" }
  ```

### `GET /health`
Unchanged contract with active persona and call count:
```json
{
  "ok": true,
  "provider": "gemini",
  "model": "gemini-3.5-flash-lite",
  "persona": "dispatchline",
  "activeCalls": 0
}
```

## 2. ConversationRelay `SetupMessage` Custom Parameters

Delivered by Twilio on WebSocket connect (`src/relay/protocol.ts`):
```json
{
  "type": "setup",
  "sessionId": "VX...",
  "callSid": "CA...",
  "from": "+14155550123",
  "to": "+14155559999",
  "customParameters": {
    "mode": "outbound_callback",
    "ticketId": "DL-1001",
    "greeting": "Hi, this is DispatchLine calling with a quick update on ticket D-L-1-0-0-1..."
  }
}
```
`CallSession` injects `mode` and `ticketId` (and the outbound greeting already spoken) into the system prompt so the LLM continues the outbound callback naturally.

## 3. Agent Tool Contracts (`src/agent/tools.ts`)

All tools return `ToolResult = { output: string; effect?: ToolEffect }` and execute in < 50 ms.

### `check_nearest_tow_unit`
- **Description**: Check availability and ETA of the nearest roadside service van or flatbed tow truck for a 5-digit US ZIP code and service type.
- **Parameters**:
  - `zipCode` (string, required): 5-digit US ZIP code (e.g. `"94107"`)
  - `serviceType` (string, required): `"flat_tire" | "dead_battery" | "mechanical_breakdown" | "out_of_fuel" | "lockout"`
- **Output**: Plain spoken-friendly summary containing `unitId`, `unitType`, `driverName`, `etaMinutes`, and whether high-demand wait applies (or clear validation error if ZIP is not 5 digits).

### `create_dispatch_ticket`
- **Description**: Create and confirm a roadside dispatch ticket once caller safety, service type, location, 5-digit ZIP code, and vehicle description are collected.
- **Parameters**:
  - `serviceType` (string, required): `"flat_tire" | "dead_battery" | "mechanical_breakdown" | "out_of_fuel" | "lockout"`
  - `location` (string, required): Highway, exit, street, or landmark
  - `zipCode` (string, required): 5-digit US ZIP code
  - `vehicleDescription` (string, required): Color and make/model of the vehicle
  - `callerSafe` (boolean, required): Whether caller confirmed they are safe and out of traffic
  - `allowDuplicate` (boolean, optional): Set `true` only if caller explicitly confirms creating a second active ticket
- **Output**: Confirmation text with ticket ID (`DL-XXXX`), assigned unit, driver name, and ETA (or duplicate-ticket warning if an active ticket already exists for `ctx.from`).

### `get_dispatch_status`
- **Description**: Look up an existing roadside dispatch ticket by ticket ID (e.g. `DL-1001`) or by the caller's phone number.
- **Parameters**:
  - `ticketId` (string, optional): Ticket ID in `DL-XXXX` format. If omitted, looks up the most recent active ticket for the caller's phone number (`ctx.from`).
- **Output**: Current status (`dispatched`, `en_route`, `arriving`, etc.), assigned unit, driver name, location, and remaining ETA—or a clear not-found message.

### `update_dispatch_ticket`
- **Description**: Update the location, 5-digit ZIP code, or service type on an existing active dispatch ticket and recalculate the unit/ETA if needed.
- **Parameters**:
  - `ticketId` (string, required): Existing `DL-XXXX` ticket ID
  - `location` (string, optional): Corrected roadway/exit/landmark
  - `zipCode` (string, optional): Corrected 5-digit ZIP code
  - `serviceType` (string, optional): Updated service type
- **Output**: Updated ticket summary with revised unit and ETA.

### Existing Call-Control Tools (Preserved)
- `end_call` (`{ reason?: string }`) → `{ effect: { kind: "end", reason } }`
- `transfer_to_human` (`{ reason: string }`) → `{ effect: { kind: "transfer", reason } }` (registered when `HUMAN_FALLBACK_NUMBER` is set, or returns clear unavailability message if invoked without fallback).

# Data Model: DispatchLine — AI Roadside Assistance Dispatcher

**Feature**: `001-dispatchline`  
**Date**: 2026-12-07

## Entities

### 1. `ServiceType` (Enum / Union)
Supported roadside assistance categories (FR-003):
- `"flat_tire"` — Tire change / spare installation
- `"dead_battery"` — Jump-start / battery assist
- `"mechanical_breakdown"` — Engine/transmission failure requiring flatbed tow
- `"out_of_fuel"` — Emergency fuel delivery
- `"lockout"` — Vehicle unlock service

### 2. `TicketStatus` (Enum / Union)
Lifecycle states of a dispatch ticket:
- `"dispatched"` — Ticket created and unit assigned
- `"en_route"` — Service unit actively driving to caller
- `"arriving"` — Service unit within ~5 minutes of location
- `"completed"` — Roadside assistance finished
- `"cancelled"` — Caller cancelled request

**Valid State Transitions**:
- `dispatched` → `en_route` | `cancelled`
- `en_route` → `arriving` | `cancelled`
- `arriving` → `completed` | `cancelled`
- Active tickets are those in `dispatched | en_route | arriving`.

### 3. `ServiceUnit`
Represents an available roadside fleet vehicle in `src/dispatch/fleet.ts`:

| Field | Type | Required | Validation / Notes |
|---|---|---|---|
| `unitId` | `string` | Yes | e.g., `"Unit-14"`, `"Unit-27"` |
| `unitType` | `"roadside_van" \| "flatbed_tow"` | Yes | `mechanical_breakdown` requires `flatbed_tow`; others use `roadside_van` (or `flatbed_tow` fallback) |
| `driverName` | `string` | Yes | Spoken first name, e.g., `"Marcus"`, `"Elena"` |
| `zipPrefixes` | `string[]` | Yes | Leading ZIP digit(s) served, e.g., `["9"]`, `["0", "1"]` |
| `capabilities` | `ServiceType[]` | Yes | Subset of `ServiceType` |
| `baseEtaMinutes` | `number` | Yes | Positive integer (typically 12–28 min); high-demand zones return 35–45 min |
| `available` | `boolean` | Yes | Default `true`; specific test ZIP prefix (e.g. `"999"`) simulates high-demand / delayed availability |

### 4. `DispatchTicket`
Represents a persisted roadside dispatch record in `src/dispatch/store.ts`:

| Field | Type | Required | Validation / Notes |
|---|---|---|---|
| `ticketId` | `string` | Yes | Unique spoken format `DL-XXXX` (sequential starting at `DL-1001`) |
| `callerPhone` | `string` | Yes | Caller E.164 or simulator ID (never logged unmasked) |
| `serviceType` | `ServiceType` | Yes | Validated against the 5 supported service types |
| `location` | `string` | Yes | Non-empty roadway / highway exit / landmark description |
| `zipCode` | `string` | Yes | 5-digit US ZIP (`^\d{5}$`) |
| `vehicleDescription` | `string` | Yes | Color + make/model (e.g., `"blue Toyota Camry"`) |
| `callerSafe` | `boolean` | Yes | Must be confirmed `true` for standard dispatch |
| `assignedUnitId` | `string` | Yes | Matched `ServiceUnit.unitId` (or `"Pending-Queue"` in high-demand edge case) |
| `assignedUnitType` | `"roadside_van" \| "flatbed_tow"` | Yes | Matched unit type |
| `driverName` | `string` | Yes | Matched driver first name |
| `etaMinutes` | `number` | Yes | Estimated arrival time in minutes (> 0) |
| `status` | `TicketStatus` | Yes | Initial value `"dispatched"` |
| `createdAt` | `string` | Yes | ISO-8601 UTC timestamp |
| `updatedAt` | `string` | Yes | ISO-8601 UTC timestamp |

### 5. `CallSessionContext` (Runtime Only)
Tracked inside `CallSession` (`src/relay/session.ts`) for the duration of a single call:

| Field | Type | Required | Notes |
|---|---|---|---|
| `mode` | `"inbound_triage" \| "outbound_callback"` | Yes | Derived from `SetupMessage.customParameters?.mode`, defaults to `"inbound_triage"` |
| `callbackTicketId` | `string \| undefined` | No | Derived from `SetupMessage.customParameters?.ticketId` for outbound updates |
| `dtmfBuffer` | `string` | Yes | Accumulates keypad digits `0–9` up to 5 digits or flush timeout |
| `dtmfTimer` | `NodeJS.Timeout \| null` | No | Cleared on flush, `*` reset, or `session.close()` |

## Relationships

- A `DispatchTicket` references one `ServiceUnit` (`assignedUnitId`).
- A caller (`callerPhone`) may have 0 or 1 **active** `DispatchTicket` by default; attempting to create a second active ticket warns the caller/LLM of the existing ticket unless explicitly confirmed as a separate vehicle/request (`allowDuplicate: true`).
- A `CallSessionContext` in `outbound_callback` mode optionally references an existing `DispatchTicket` (`callbackTicketId`) to ground the opening greeting and follow-up Q&A.

import type { DispatchTicket } from "../dispatch/types.js";

/** Runs one parameterized query and returns its rows. */
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const USED_THIS_MONTH =
  "(SELECT coalesce(sum(seconds), 0) FROM relay_calls WHERE started_at >= date_trunc('month', now(), 'UTC'))";

/**
 * State that must outlive a Neon Function, which is stopped whenever it is idle: tickets, the
 * hourly outbound cap, and the monthly call-time budget that keeps the hosting bill small.
 */
export class NeonState {
  constructor(
    private readonly query: Query,
    private readonly limits: { monthlySeconds: number; callSeconds: number; outboundPerHour: number },
  ) {}

  /** True while this month's budget still has room for one more full-length call. */
  async hasBudget(): Promise<boolean> {
    const rows = await this.query(`SELECT ${USED_THIS_MONTH} + $1::int <= $2::int AS ok`, [
      this.limits.callSeconds,
      this.limits.monthlySeconds,
    ]);
    return rows[0]?.ok === true;
  }

  /** Reserves a full-length call, so a crash can only over-count. Returns undefined when the budget is used up. */
  async beginCall(): Promise<string | undefined> {
    const rows = await this.query(
      `INSERT INTO relay_calls (seconds) SELECT $1::int WHERE ${USED_THIS_MONTH} + $1::int <= $2::int RETURNING id::text`,
      [this.limits.callSeconds, this.limits.monthlySeconds],
    );
    return rows[0]?.id as string | undefined;
  }

  /** Replaces the reservation with the real duration, and drops old caller data. */
  async endCall(id: string, seconds: number): Promise<void> {
    await this.query("UPDATE relay_calls SET seconds = $2::int WHERE id = $1::bigint", [id, Math.ceil(seconds)]);
    await this.query("DELETE FROM tickets WHERE created_at < now() - interval '7 days'");
  }

  async recentTickets(): Promise<DispatchTicket[]> {
    const rows = await this.query(
      "SELECT data FROM tickets WHERE created_at > now() - interval '24 hours' ORDER BY created_at",
    );
    return rows.map((r) => r.data as DispatchTicket);
  }

  async saveTicket(ticket: DispatchTicket): Promise<void> {
    await this.query(
      "INSERT INTO tickets (ticket_id, data) VALUES ($1, $2::jsonb) ON CONFLICT (ticket_id) DO UPDATE SET data = excluded.data",
      [ticket.ticketId, JSON.stringify(ticket)],
    );
  }

  async reserveTicketNumber(): Promise<number> {
    const rows = await this.query("SELECT nextval('ticket_seq')::int AS n");
    return rows[0]?.n as number;
  }

  /** Records one outbound call, or returns false when the hourly cap is reached. */
  async takeOutbound(): Promise<boolean> {
    const rows = await this.query(
      `INSERT INTO outbound_calls (created_at) SELECT now()
         WHERE (SELECT count(*) FROM outbound_calls WHERE created_at > now() - interval '1 hour') < $1::int RETURNING id`,
      [this.limits.outboundPerHour],
    );
    return rows.length > 0;
  }
}

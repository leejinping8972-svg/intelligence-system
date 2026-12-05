// A durable cookie restores the account when the browser is opened again.
// Sessions still expire absolutely and can be revoked by logout or account edits.
export const SESSION_DURATION_MS = 30 * 24 * 60 * 60_000;
export const SESSION_IDLE_MS = SESSION_DURATION_MS;

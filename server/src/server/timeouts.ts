/**
 * Request timeout hierarchy shared by the API server and its diagnostics.
 *
 * Keep this ordered: PostgreSQL connect < API request < browser HTTP client. The browser
 * waits long enough to receive the server's structured error instead of aborting first.
 */
export const DB_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_API_REQUEST_TIMEOUT_MS = 20_000;
export const BROWSER_CLIENT_TIMEOUT_MS = 25_000;

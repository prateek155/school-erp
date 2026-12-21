/** Dates are stored as ISO calendar strings (YYYY-MM-DD); timestamps use UTC ISO-8601 (Z) so clients format exact local time. */
const pad = (n: number) => String(n).padStart(2, '0');
export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISO(new Date());
export const nowISO = () => new Date().toISOString();
/** UTC ISO-8601 timestamp a number of seconds from now, used for short-lived kiosk jobs. */
export const afterSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
export const parseISO = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso: string, n: number) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); };
/** 1 = Monday … 7 = Sunday */
export const weekday = (iso: string) => ((parseISO(iso).getDay() + 6) % 7) + 1;
export const isValidDate = (iso: unknown): iso is string => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && toISO(parseISO(iso)) === iso;
export const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

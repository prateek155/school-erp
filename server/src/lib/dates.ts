/** Dates are stored as ISO calendar strings (YYYY-MM-DD) and handled in local time. */
const pad = (n: number) => String(n).padStart(2, '0');
export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISO(new Date());
export const nowISO = () => { const d = new Date(); return `${toISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
/** Local-time timestamp a number of seconds from now, used for short-lived kiosk jobs. */
export const afterSeconds = (seconds: number) => {
  const d = new Date(Date.now() + seconds * 1000);
  return `${toISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
export const parseISO = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso: string, n: number) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); };
/** 1 = Monday … 7 = Sunday */
export const weekday = (iso: string) => ((parseISO(iso).getDay() + 6) % 7) + 1;
export const isValidDate = (iso: unknown): iso is string => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && toISO(parseISO(iso)) === iso;
export const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

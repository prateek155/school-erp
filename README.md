# Kaksha ERP (placeholder name)

A multi-school ERP: one platform, many schools, each in its own private workspace.

- **Three school-facing portals**: School Admin, Teacher, Student and Parent.
- **A separate platform-owner area** for the company operating the ERP (create and suspend
  schools, subscriptions, per-school modules, support details, change history). School
  accounts cannot open it.

> **This build is designed for cloud VPS hosting with HTTPS.** A small Node API (`server/`)
> runs the service layer against a PostgreSQL database and the browser talks to it over HTTP.
> Sign-in requires a user ID and password per portal. Because it can hold real school data,
> run it behind HTTPS with `DEMO_MODE` off, strong database credentials and daily backups —
> see [`deploy/README.md`](deploy/README.md).

"Kaksha ERP" is a placeholder for `[PRODUCT NAME]`. Change it in `src/config.ts` and the
`<title>` in `index.html`.

## Run it

```bash
npm install
npm run db:init     # first time only: create a private PostgreSQL cluster + database
npm run dev:all     # API (port 8787) + Vite dev server (port 5173)
```

Then build or test:

```bash
npm run build       # type-check + production build into dist/
npm start           # serve the API *and* dist/ on port 8787
npm test            # access, staff attendance, persistence, auth/index, security and school logo tests
```

Requires Node 18 or newer and PostgreSQL 14+ on the machine (`initdb`, `pg_ctl`, `psql`,
`createdb` must be on PATH). `npm run db:init` creates an isolated cluster in `.pgdata` on
`127.0.0.1:5433` with trust auth for localhost only; it never touches the machine-wide
PostgreSQL service.

Configuration lives in `.env` (copied from `.env.example`):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Required. |
| `DATABASE_SSL_CA` / `PGSSLROOTCERT` | Optional PEM certificate or CA file path for a managed PostgreSQL server whose chain is not in Node's trust store. TLS certificates are always verified. |
| `API_PORT` | Port for the API server. Default `8787`. |
| `API_REQUEST_TIMEOUT_MS` | Server-side request timeout. Default `20000`; keep the browser client timeout above it. |
| `NODE_ENV=production` | On the cloud VPS: turns on HSTS and the Content-Security-Policy, and disables loopback-origin CORS exceptions. |
| `TRUST_PROXY=1` | Set when Caddy/nginx sits in front on the same host. |
| `ALLOWED_ORIGINS` | Comma-separated browser origins allowed to call the API cross-origin. Empty means same-origin only (plus loopback dev servers when not in production). |
| `DEMO_MODE` / `VITE_DEMO_MODE` | Demo-only services and controls. Leave unset in production. `VITE_DEMO_MODE` is baked in at build time. |
| `KIOSK_JOB_TTL_SECONDS` | Lifetime of a one-time kiosk face job. Default `90`. |
| `KIOSK_PAIRING_TTL_MINUTES` | Lifetime of an office-issued agent pairing code. Default `30`. |
| `KIOSK_OFFLINE_SECONDS` | No-heartbeat window before the kiosk camera is treated as offline. Default `45`. |
| `FACE_MATCH_THRESHOLD` | SFace cosine threshold for matching the signed-in teacher. Default `0.50`; values at or below `0.40` are rejected. |
| `RATE_LIMIT_MAX_KEYS` | Upper bound on per-IP/ID counters kept in memory. Default `50000`; expired counters are swept every minute. |

School camera settings (RTSP URL, pairing code, model folder, state file) live only in
`face-service/.env` on the school mini PC, never in the cloud ERP's `.env`.

Useful database commands: `npm run db:start`, `npm run db:stop`, `npm run db:status`,
`npm run db:reset` (empties the schema; restart the API to reseed).

If you already run PostgreSQL elsewhere, point `DATABASE_URL` at it; the API creates its own
tables on first start and seeds the demo data.

`scripts/walk.mjs` is a real-browser walkthrough (needs Chrome and a running
`npm start`): it signs in as each kind of account, opens every navigation link,
exercises the main workflows and writes screenshots to `shots/`.

## Demo accounts

Every account signs in with a **user ID** and a password. Teachers and students have an ID
built from their employee or admission number at their school’s own domain, for example
`GPS-T01@greenfield.example` and `GPS/2025/001@greenfield.example`. That domain is part of
the ID, so an ID can only ever open its own school’s workspace. Administrators, parents and
platform staff keep the shorter `ADM-`, `PAR-` and `PLT-` forms. The sample database ships
with one working password per portal:

| Portal | Password | Example ID |
| --- | --- | --- |
| School administration | `Admin@2026` | `ADM-1003` (Meenakshi Rathore) |
| Teacher portal | `Teach@2026` | `GPS-T01@greenfield.example` (Anita Deshmukh) |
| Student and parent portal | `Family@2026` | `GPS/2025/001@greenfield.example` (Meera Khan), `PAR-1058` (Sunita Khan, 2 children) |
| Platform owner controls | `Owner@2026` | `PLT-1` (Neha Kapoor) |

The sign-in screen lists a working ID for each portal under "Demo sign-in details", so the
demo can always be explored. Accounts created later — by an admission, a spreadsheet import
or the office adding a teacher — start with the initial password `123456` and are asked to
choose their own at first sign-in. Their IDs follow the same school-domain rule: a student's
admission number or a teacher's employee number, then `@` and the school's domain. A blank
admission number is assigned one automatically. Administrator accounts are imported by the
platform owner from the platform area; a school cannot create one for itself.

**Changing and resetting a password.** An administrator, teacher or student chooses their
own password once, at first sign-in. After that they **cannot change it again on their
own** — the platform owner must reset an administrator's password, and the school office or
the teacher appointed to edit the staff calendar and timetable resets a teacher's or
student's. If they forget it, the "Forgot your password?" page **does not reset anything**:
it explains who to contact. A reset returns the account to `123456`, signs it out everywhere
and lets the person choose one new password at the next sign-in. Parents and platform staff
have no reset path, so they keep a once-every-24-hours self-service change instead. User IDs
are never recovered or sent back — the school office can look a school account up.

### Sample workspaces

| Workspace | What it shows |
| --- | --- |
| Greenfield Public School | All built modules on. Admin: *Meenakshi Rathore*. Teacher *Anita Deshmukh* is class teacher of 6-A and teaches only 6-A and 6-B. Parent marked "2 children" has children in 6-A and 8-A. Students can open their own fee status; the office can turn that off in *School settings*. |
| Riverside Academy | Fees, exams and homework are **off**: navigation hides them and their URLs are blocked. |
| Hilltop Model School | Suspended workspace: sign-in is refused. |
| Platform owner | The private control area. |

"Reset demo data" on the sign-in screen restores fresh sample data dated from today.
All names, schools, figures and plan names are invented. No prices are stored.

## Staff attendance and school-kiosk face check-in

Teachers get **My attendance** in their portal: today's status, check-in and check-out,
their own history, half-day requests and, on the school kiosk only, consent-based face
setup. The office gets **Staff attendance**: a date-range report for every teacher, a
manual fallback, approval or refusal of half-day requests, and pairing/revocation of
**School camera kiosks**. A half-day is a morning or afternoon session and counts as `0.5`
in the attendance percentage.

**Optional per school.** Face attendance is the `face_attendance` module, switched on or
off for each school by the platform owner under **Platform → school → Modules**. It
requires Attendance. With it off, staff attendance, manual marking, half-day requests and
the rest of the ERP keep working; kiosk screens hide face controls, the office sees no
kiosk panel, the camera agent pauses, unfinished face checks are cancelled, and no
attendance records or face templates are deleted. Switching it back on resumes the same
kiosk, agent token and templates without re-pairing.

### Cloud ERP, school camera

The ERP runs on a cloud VPS with HTTPS and does not depend on any school admin PC. Face
attendance uses the school's existing **IP/CCTV camera** through a small always-on camera
agent on a school mini PC:

```
Kiosk browser (school PC) ──HTTPS──▶ Cloud ERP ◀──outbound HTTPS── Camera agent (mini PC)
                                        │                              │
                                   PostgreSQL                 RTSP (school LAN only)
                                                                       ▼
                                                              Existing IP/CCTV camera
```

- The office creates a kiosk and receives **two one-time setup secrets**: a kiosk browser
  link (kept in that browser's local storage on the school kiosk PC) and a pairing code for
  the camera agent. The server stores only SHA-256 hashes. The kiosk can be re-keyed or
  revoked at once; revoking also invalidates its agent token and unfinished face checks.
- Only a browser holding an active **kiosk key** can create face jobs. A teacher's personal
  phone or laptop has no face setup or check-in button, and the server refuses face enrol
  or check-in requests without a valid kiosk key. History and half-day requests still work
  everywhere. The browser never opens a camera; the camera policy is disabled.
- A teacher signs in at the kiosk and starts a check-in/out. The ERP creates a **one-time,
  short-lived job** (90 seconds by default) bound to that teacher and kiosk, with a random
  **blink + head-turn** liveness action. A newer request replaces an unfinished older one.
- The **camera agent** on the school mini PC polls the ERP over outbound HTTPS, claims the
  job, reads the school camera over RTSP, runs MediaPipe liveness and YuNet/SFace on the
  mini PC, and posts back only liveness flags + one averaged 128-number embedding.
  **Camera frames stay at school in memory and are discarded**; they are never sent to the
  ERP, never stored in jobs or templates. The ERP refuses any agent result that contains
  frames.
- The ERP matches that embedding against the **signed-in teacher's own** stored template.
  A photo, a replay, or a live colleague's face fails. The job is single-use and idempotent:
  an agent retry returns the stored outcome and never records attendance twice.
- If the camera agent or camera is offline (no heartbeat for 45 seconds, camera error, or
  a stopped mini PC), only face check-in pauses; the cloud ERP, all portals and office
  manual marking keep working. Enrolment consent is explicit and a teacher can delete their
  face data at any time (attendance history is kept). If MediaPipe or the models are
  unavailable the agent reports "Face engine not ready" and face check-in stays paused; it
  never falls back to a photo.

The agent lives in [`face-service/`](face-service/README.md), and the full VPS, HTTPS,
backup, update and mini-PC setup guide is in [`deploy/README.md`](deploy/README.md).

## How it is put together

```
server/
  index.ts             Express API: POST /api/rpc (browser), /api/agent/* (school camera agent)
  database.ts          PostgreSQL schema, migrations, row-level persistence, backups and seeding
scripts/
  pg.mjs               create/start/stop/reset the local PostgreSQL cluster
  dev.mjs              run the API and Vite together
deploy/
  README.md            VPS + HTTPS + PostgreSQL + backups + updates + agent runbook
  Caddyfile            HTTPS reverse proxy
  kaksha-erp.service   systemd unit for the cloud API/web app
  kaksha-agent.service optional systemd unit for a Linux school mini PC
  backup.sh            daily pg_dump with retention
src/
  config.ts            product name, default locale and currency
  domain/              types and the central module catalogue (modules.ts)
  server/              the service layer
    authz.ts           ALL authorization rules (roles, school scope, modules, class/student scope)
    api.core.ts        sign-in, platform controls, core school records
    api.modules.ts     attendance, timetable, exams, fees, homework, communication, exports
    api.staff.ts       staff attendance, half-day approval, kiosk devices and face jobs
    api.agent.ts       outbound agent protocol: pairing, heartbeat, claim and report job
    face.ts            kiosk secrets, job/embedding rules and cosine match helpers
    api.local.ts       the functions the browser/Node RPC surface runs (no agent methods)
    api.ts             the HTTP client the UI imports (same signatures)
    db.ts, seed.ts     in-memory working copy, persistence hook, and sample data
    sessions.ts        random tokens, hashed storage, lifetime and idle expiry
  lib/                 session, data hooks, date/money formatting and kiosk key storage
  ui/                  shared components (tables, forms, dialogs, status labels) and the app shell
  pages/Kiosk.tsx      saves the office's kiosk link key into the school kiosk browser
  features/            screens shared between portals (FaceJobDialog, register, timetable…)
  portals/admin|teacher|family   the three school portals
  platform/            platform-owner controls
face-service/          school mini PC camera agent: RTSP + MediaPipe liveness + SFace embedding
tests/access.test.ts   tenant, role, parent-link, module and session tests
tests/staff-attendance.test.ts   staff scope, half-day approval, kiosk pairing/revocation,
                                 personal-device refusal, job expiry/replay and face matching
```

### Database

PostgreSQL is the source of truth. `server/database.ts` keeps the existing domain model
intact: one table per collection (`schools`, `users`, `students`, `timetable`, …) with an
indexed `school_id` and a `jsonb` document, plus `app_meta` for the schema version and
`sessions` for sign-ins. Schema v10 added `staff_attendance`, `staff_requests`,
`face_templates`, `kiosk_devices` and `face_jobs`; schema v11 makes face attendance an
optional per-school module (`face_attendance`) and keeps it enabled during migration for
schools that already have a kiosk or face template. Schema v12 adds `fcm_tokens` for push
notifications, and schema v13 adds persistent platform broadcasts and subject-wise attendance.
An older database gains the empty tables in place, keeps every school record, and a JSON snapshot is written to `backups/`
before the upgrade. Only an empty database is seeded. The API loads that state into memory at startup.
Service mutations run under a fair read/write lock; a change tracker records only the rows and
sessions that actually changed, and PostgreSQL receives row-level upserts/deletes in a
transaction. Writes for different schools persist concurrently, writes for the same school stay in
order, and platform/global writes are exclusive; a failed batch is retained and merged into the
next save. Reads are isolated from in-progress writes and return detached copies. Audit history is
trimmed to `AUDIT_RETENTION_DAYS` (default 365) and `AUDIT_MAX_ENTRIES` (default 10000). A
pre-migration JSON snapshot in `backups/` can be restored with
`npm run db:restore -- backups/<file>.json --yes` (stop the API first).

### Access control

The UI never reads data directly; every call goes through `api.*`, and every `api`
function begins with `authorize(token, roles, module?)` or `authorizePlatform(token)`:

- resolves the session and rejects deactivated accounts;
- rejects the wrong role, and platform accounts in school data (and the reverse);
- rejects suspended schools;
- rejects calls for a module the school does not have enabled;
- returns the caller's school, and every query filters by that school.

Record scope lives in the same file: an administrator sees the whole school; a teacher
sees classes they teach or are class teacher of, plus classes an administrator has
explicitly granted (Accounts and access → Class access); a student sees only themself; a
parent sees only linked children. Hiding buttons is a convenience on top; the checks above
are what enforce it, and `tests/access.test.ts` exercises them. Staff attendance follows the
same rule: a teacher sees only their own days, while the office sees the team report, marks
the manual fallback and approves half-day requests. Only the office can manage kiosks. Face
check-in is refused without an active kiosk key, is bound to the signed-in teacher and one
kiosk, and requires a live match; the agent protocol is on separate `/api/agent/*` routes
with bearer device tokens and is not part of the browser RPC surface.
`tests/staff-attendance.test.ts` exercises these rules.

### Modules

`src/domain/modules.ts` is the catalogue. Each school stores its enabled keys in
`school.modules`. Built: core records, attendance (including staff attendance and half-day
approval), optional staff face attendance, timetable, exams and results, fees, homework,
communication. Listed as **planned** and not switchable: transport, library, staff HR and
payroll, inventory, hostel, custom reports.

Turning a module off for a school hides its navigation, blocks its routes (including by
direct URL) and makes its API calls fail with `module_disabled`. Nothing is deleted;
turning it back on restores the records. Other schools are unaffected.

### Audit history

Changes to account access, student records, guardians' links, fees, exams, settings,
modules, subscriptions and workspace status are written to an audit log, shown under
"Change history" in the admin portal and in the platform area.

### School logo and report cards

A school logo is optional. The platform owner can attach one while creating a school, or
add, replace or remove it later under **Platform → school → School details → Edit
details**. A school administrator can manage the same logo from **School profile**. PNG,
JPEG and WebP files up to 1 MB are accepted after checking their magic bytes; the browser
previews the logo and falls back to a neutral school icon when none is set.

The logo is stored as a small data URL on the school's existing JSONB row, so no schema
migration is needed. Omitting the field on an update keeps the current logo (older clients
remain compatible), while sending an empty value removes it. Report cards in the admin,
teacher, student and parent portals show the logo beside the school name; class result
tables carry the logo once per response while each student's report card uses it.

## Security

Built in:

1. **Sessions** — 256-bit random tokens. Only a SHA-256 hash is stored, so a database copy
   cannot be replayed. Each session has a 12-hour lifetime and a 2-hour idle timeout
   (`SESSION_TTL_HOURS`, `SESSION_IDLE_MINUTES`). Changing a password, a staff reset or
   deactivating an account ends that person's other sessions.
2. **Passwords** — scrypt with a per-password salt and constant-time comparison
   (`src/server/passwords.ts`). Weak passwords are rejected, new accounts must choose a new
   one at first sign-in, and administrators, teachers and students may do that **once** —
   after that the platform owner resets an administrator, and the school office or the
   calendar/timetable faculty resets a teacher or student. Parents and platform staff keep a
   once-every-24-hours self-service change. Only the platform owner can import an
   administrator; a school cannot create one for itself.
3. **Sign-in defence** — failed attempts are limited per ID (5) and per IP (50) for
   15 minutes, every API call is capped per IP per minute, and password lookups are throttled
   so IDs cannot be enumerated quickly.
4. **Demo controls are opt-in** — `demoSignInHelp` (sample passwords) and `resetDemo`
   (replaces the database) only run when `DEMO_MODE=1`. The login page only builds those
   controls when `VITE_DEMO_MODE=1`, and the server blocks them regardless.
5. **HTTP** — `x-powered-by` off, `nosniff`, frame denial, referrer and permissions policy,
   COOP/CORP. With `NODE_ENV=production` it also sends HSTS and a Content-Security-Policy.
   Browser origins are checked on every `/api` request: same-origin is always allowed,
   `ALLOWED_ORIGINS` is the cross-origin allow-list, and in production an unset list means
   same-origin only. PostgreSQL TLS certificates are verified; use `DATABASE_SSL_CA` or
   `PGSSLROOTCERT` for a private CA. Request/agent errors are emitted as structured JSON with
   an `X-Request-Id` (also returned in error bodies) for support without logging secrets.
6. **Data safety** — an existing database is migrated in place, never reseeded. A JSON
   snapshot is written to `backups/` before every schema upgrade.
7. **Face attendance** — school-camera only. The office pairs/revokes kiosks; only hashes of
   the kiosk key, pairing code and agent token are stored. One-time, short-lived jobs are
   bound to one teacher and one kiosk; the agent authenticates outbound with its bearer
   token on `/api/agent/*`, which is separate from the browser RPC surface. Liveness
   (random blink + head turn) is mandatory, frames are refused by the ERP and never stored
   or sent to the cloud, and the returned averaged embedding must match the signed-in
   teacher's template. Consent is explicit, the teacher can delete their face data, and if
   the camera/agent/MediaPipe is unavailable face check-in pauses without affecting the
   rest of the ERP. The platform owner can switch face attendance off per school; kiosk
   actions, agent calls and face jobs then fail with `module_disabled` while manual staff
   attendance keeps working. The default match threshold is `0.50`, and weaker configured
   values are ignored. Downloaded model files are pinned by SHA-256 before loading.

Before a real deployment (full steps in [`deploy/README.md`](deploy/README.md)):

- Copy `.env.example` to `.env` on the VPS, set `NODE_ENV=production`, `TRUST_PROXY=1`
  behind Caddy, `ALLOWED_ORIGINS` to your HTTPS address, and **remove**
  `DEMO_MODE`/`VITE_DEMO_MODE` (also do not build with `VITE_DEMO_MODE`).
- Keep `.env`, `firebase-service-account.json`, `dart_defines.local.json` and
  `face-service/.env` off version control (`chmod 600`, never in logs or screenshots). If a
  credential was ever exposed, rotate the database password, Firebase service-account key
  and any camera password before going live; deleting the file alone is not enough.
- Serve the app and API over HTTPS from the VPS with Caddy (or nginx). Only ports 80/443
  need to be open; never expose PostgreSQL or the Node port.
- Install the camera agent on the school mini PC, download the models, configure the RTSP
  sub-stream URL there, and pair it once with the office's code. The school opens no
  inbound ports, and the ERP never depends on the school admin PC.
- Replace or secure the seeded sample schools/accounts before inviting real users; sample
  accounts have public passwords.
- Take daily PostgreSQL backups (`pg_dump`, off-site copy) as well as the automatic
  pre-migration JSON snapshots, and test a restore.
- Distribute initial passwords securely; there is no email or SMS delivery.
- The API is a single Node process with an in-memory working copy, change tracker,
  per-process rate limits and persistence queues. It takes a PostgreSQL advisory lock at
  startup and refuses to start a second replica against the same database. Run exactly one
  process (as in `deploy/kaksha-erp.service`) until state/coordination is externalized.


## Known limitations

- Staff attendance uses a fixed morning/afternoon half-day definition. Detailed shift
  timings and automatic late/early-leave rules are not set yet; the office can mark those
  statuses manually. Working hours will be added when the school decides them.
- Face check-in uses the school's normal RGB IP/CCTV camera through the mini-PC agent. It
  stops printed photos, phone screens and ordinary replay videos, but a sophisticated 3D
  mask needs a depth camera. The agent needs Python 3.11/3.12, MediaPipe and the models
  installed and running; without them face check-in is refused. The cloud ERP serves the
  kiosk page, but the camera must be reachable on the school LAN by the mini PC.
- Kiosk links and pairing codes are shown once in the office portal. If the kiosk browser's
  site data is cleared or a code expires, the office issues new setup codes (the agent must
  then be paired again too).
- Demo mode: when `DEMO_MODE=1`, sample accounts share public passwords and every new account
  starts with `123456`. There is no email/SMS delivery of any kind, and every browser shares the
  one PostgreSQL database.
- The API is a single-replica, in-memory design: the working copy, change tracker and
  rate-limit windows live in one Node process (a PostgreSQL advisory lock prevents a second
  replica against the same database). PostgreSQL receives only changed rows and sessions in
  transactional batches, but full state is still loaded into memory at startup.
- Messages and notices stay inside the app; nothing is sent by email or SMS.
- Fees are recorded by the office. There is no online payment. Parents always see their children's fees; each school decides whether students can also see their own, under *School settings*.
- "Downloadable school documents" are limited to printable report cards, invoices and receipts.
- One academic year is active at a time; records are not yet partitioned by year, and there
  is no year-end promotion of classes.
- Exams have one maximum mark for all subjects and no per-subject date sheet.
- Password recovery does not reset anything from the sign-in page: it names the platform
  owner for an administrator, or the calendar and timetable faculty member or the school
  office for a teacher, student or parent, who reset the password in the app (IDs themselves
  are never recovered, and there are no invitations or two-factor sign-in). An
  administrator, teacher or student changes their own password only once; after that a reset
  is required. Parents and platform staff keep a once-every-24-hours self-service change.
- Interface text is English only. Date, number and currency formats are configurable per school.
- Accessibility has been built in (labels, focus, contrast, keyboard dialogs) but has not
  had a formal audit or screen-reader testing.
- When the app is embedded in another page's frame, routing is kept in memory, file
  downloads fall back to "Copy as CSV", and printing is unavailable.

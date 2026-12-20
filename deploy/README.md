# Cloud deployment runbook

This is the operating guide for running Kaksha ERP on a cloud VPS with the school-side
camera agent. Commands use Ubuntu 22.04/24.04 as the example VPS. A Windows school mini PC
is covered in the agent section.

## 1. What runs where

```
                         Cloud VPS (HTTPS, public)
   Teacher phone ──┐      ┌─────────────────────────────────────────┐
   Admin PC ───────┼─────▶│ Caddy :443 (automatic TLS)              │
   School kiosk    │      │   └─▶ Node ERP + built web app :8787    │
   browser  ───────┘      │         └─▶ PostgreSQL (local only)     │
                          └──────────────────▲──────────────────────┘
                                             │ outbound HTTPS
                                    (agent polls for jobs, posts face code)
                          ┌──────────────────┴──────────────────────┐
                          │ School mini PC: camera agent            │
                          │   └─▶ existing IP/CCTV camera over RTSP │
                          │       (school LAN only)                  │
                          └──────────────────────────────────────────┘
```

- **No school PC is required for the ERP.** Closing the admin PC, or losing power at the
  school, does not affect the cloud ERP, teacher/student portals, or office manual marking.
- **School opens no inbound ports.** The mini PC agent connects out to the VPS on 443; the
  cloud never connects back into the school network. The camera is only reachable from the
  school LAN.
- **Only face check-in depends on the mini PC and camera.** If either is offline, the kiosk
  shows face check-in as paused and the office marks attendance manually. Everything else
  keeps working.
- **Frames never reach the cloud.** Liveness and face embedding happen on the mini PC.
  The agent sends only liveness flags and one averaged face code for the signed-in teacher's
  short-lived job; the ERP matches it and stores the result. Frames are in memory only.

Ports: VPS inbound **443** (and 80 for the TLS redirect). Do not expose PostgreSQL (5432)
or Node (8787). Restrict SSH (22) to your own address.

## 2. Prepare the VPS

Use a small Linux VPS (2 vCPU / 4 GB RAM is comfortable; 2 GB minimum) with a domain name
whose DNS `A` record points at the VPS.

```bash
sudo apt update && sudo apt install -y curl git ca-certificates postgresql postgresql-contrib caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # Node 20 or newer
```

Create the app user, put the code in `/opt/kaksha-erp`, and create the database with a
strong random password (URL-encode characters such as `@`, `/`, `#`, `:` in `DATABASE_URL`):

```bash
sudo useradd --system --home /opt/kaksha-erp --shell /usr/sbin/nologin kaksha
sudo mkdir -p /opt/kaksha-erp
sudo chown kaksha:kaksha /opt/kaksha-erp
sudo -u kaksha git clone https://github.com/shauryaagrawal626/kaksha-erp.git /opt/kaksha-erp

sudo -u postgres psql -c "CREATE USER kaksha_erp WITH PASSWORD 'replace-with-a-long-random-password';"
sudo -u postgres psql -c "CREATE DATABASE kaksha_erp OWNER kaksha_erp;"
```

### Production `.env`

```bash
sudo -u kaksha cp /opt/kaksha-erp/.env.example /opt/kaksha-erp/.env
sudo -u kaksha nano /opt/kaksha-erp/.env
sudo chmod 600 /opt/kaksha-erp/.env
```

Set at least:

```dotenv
DATABASE_URL=postgresql://kaksha_erp:YOUR_DB_PASSWORD@127.0.0.1:5432/kaksha_erp
API_PORT=8787
NODE_ENV=production
TRUST_PROXY=1
ALLOWED_ORIGINS=https://erp.yourschool.example
```

Do **not** set `DEMO_MODE` or `VITE_DEMO_MODE`. Keep the kiosk defaults unless you have a
reason to change them (`KIOSK_JOB_TTL_SECONDS=90`, `KIOSK_PAIRING_TTL_MINUTES=30`,
`KIOSK_OFFLINE_SECONDS=45`, `FACE_MATCH_THRESHOLD=0.50`). Values at or below `0.40` are
ignored. Leave `API_REQUEST_TIMEOUT_MS` at its `20000` default (below the browser client's
25-second timeout, above the 15-second database connect timeout).

TLS to PostgreSQL is always certificate-verified. A managed database with a private CA can
point `DATABASE_SSL_CA` (or `PGSSLROOTCERT`) at its CA certificate file. `ALLOWED_ORIGINS`
is an explicit cross-origin allow-list; when it is empty, production only accepts
same-origin browser requests.

### Secret handling and rotation

`.env`, `firebase-service-account.json`, `dart_defines.local.json`,
`face-service/.env`, and backups are ignored by git. Keep them mode `600`, owned by the
service user, and out of screenshots, tickets, and chat. If any of these values were ever
committed, logged, or shared:

1. Rotate the PostgreSQL role password (or Neon credential), then update `DATABASE_URL`.
2. Revoke the old Firebase service-account key in Google Cloud IAM and download a new one
   (or store it in a secret manager and pass `FIREBASE_SERVICE_ACCOUNT_JSON` at runtime).
3. Change the school camera/RTSP password and re-pair the agent with new setup codes.
4. Remove the old value from `.env`, restart the service, and confirm old sessions/keys no
   longer work. Removing the file alone does not revoke an exposed secret.

Install, build the web app and install the service:

```bash
cd /opt/kaksha-erp
sudo -u kaksha mkdir -p /opt/kaksha-erp/backups
sudo -u kaksha npm ci --include=dev   # tsx is a devDependency and is needed at runtime
sudo -u kaksha npm run build          # must be run without VITE_DEMO_MODE
sudo cp deploy/kaksha-erp.service /etc/systemd/system/kaksha-erp.service
sudo systemctl daemon-reload
sudo systemctl enable --now kaksha-erp
sudo journalctl -u kaksha-erp -n 50 --no-pager   # should show [api] listening and [db] ready
```

### HTTPS with Caddy

```bash
sudo cp /opt/kaksha-erp/deploy/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/erp.example.com/erp.yourschool.example/g' /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -fsS https://erp.yourschool.example/api/health   # {"ok":true,"database":"postgresql"}
```

Open the firewall only for SSH, HTTP and HTTPS:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Caddy gets and renews the certificate automatically. If DNS is not ready yet, fix DNS first;
Let's Encrypt cannot issue a certificate until the domain points to the VPS.

### First start and demo-data warning

An **empty** database is seeded with sample schools and accounts dated from today. Those
sample accounts have public passwords listed in the root `README.md`. Before real staff
use the system:

1. Sign in to the platform area (`PLT-1` / `Owner@2026`), change its password, create or
   secure your real school workspace, import the real administrators, and reset their
   passwords.
2. Suspend sample schools you do not need, reset any sample administrator you keep, and
   replace sample teachers/students with real ones. Never leave a sample admin on its
   public password.
3. Changing the school workspace is normal in-app setup; deleting the database and
   reseeding is never required for an update.

## 3. Backups and restore

Take a daily `pg_dump` and copy it off the VPS (object storage or another machine). The
repository includes a backup script:

```bash
sudo install -m 755 /opt/kaksha-erp/deploy/backup.sh /opt/kaksha-erp/deploy/backup.sh
sudo -u kaksha bash /opt/kaksha-erp/deploy/backup.sh     # test it now
# crontab -u kaksha -e
# 30 2 * * * /bin/bash /opt/kaksha-erp/deploy/backup.sh >> /var/log/kaksha-backup.log 2>&1
```

Dumps go to `/opt/kaksha-erp/backups/postgres/` and are kept for 14 days. The app also
writes a JSON snapshot to `/opt/kaksha-erp/backups/` before every schema migration. To roll
back to one of those snapshots instead of a full dump, stop the app and run:

```bash
sudo systemctl stop kaksha-erp
sudo -u kaksha bash -c 'cd /opt/kaksha-erp && set -a && . ./.env && set +a && npm run db:restore -- backups/pre-migration-v10-YYYY-MM-DDTHH-MM-SS-sssZ.json --yes'
sudo systemctl start kaksha-erp
curl -fsS https://erp.yourschool.example/api/health
```

The restore validates the snapshot, then replaces rows table-by-table in one transaction
without dropping tables. Without `--yes` it asks you to type `RESTORE`.

Restore as the `kaksha` user (the dump file is readable only by that user) while the app
is stopped. This rolls data back to the moment of the dump:

```bash
sudo systemctl stop kaksha-erp
sudo -u postgres dropdb --if-exists kaksha_erp
sudo -u postgres createdb -O kaksha_erp kaksha_erp
sudo -u kaksha bash -c 'set -a && . /opt/kaksha-erp/.env && set +a && pg_restore --no-owner --no-privileges --dbname="$DATABASE_URL" /opt/kaksha-erp/backups/postgres/kaksha-erp-YYYYMMDDTHHMMSSZ.dump'
sudo systemctl start kaksha-erp
curl -fsS https://erp.yourschool.example/api/health
```

Test a restore on a spare database before you need it. A backup that has never been
restored is only a hope.

## 4. Updating without losing data

Only deploy an update that has passed `npm run typecheck`, `npm test` and `npm run build`,
and that the school has approved.

```bash
cd /opt/kaksha-erp
sudo -u kaksha git fetch origin
sudo -u kaksha git checkout main
sudo -u kaksha git pull --ff-only
sudo -u kaksha npm ci --include=dev
sudo -u kaksha npm run build
sudo -u kaksha bash deploy/backup.sh
sudo systemctl restart kaksha-erp
```

What happens on restart:

- Existing data is migrated **in place**; a JSON snapshot is written to `backups/` first
  (for example `pre-migration-v10-...json` before schema v11 makes face attendance an
  optional per-school module). Nothing is reseeded.
- Staff attendance, face templates, users, fees and every other school record are kept.
  Schools that already have a kiosk or face template keep face attendance enabled during
  the migration; other schools have it off until the platform owner enables it under
  **Platform → school → Modules**.
- Optional school logos are stored as PNG/JPEG/WebP data URLs (max 1 MB) inside each
  school's existing JSONB document. No schema migration is required: existing schools show
  the default icon until a logo is uploaded, and rolling back to an earlier app version
  leaves stored logos untouched.
- Sessions are stored in PostgreSQL, so signed-in users stay signed in. The restart causes
  a few seconds of interruption; avoid peak attendance time.
- Kiosk browser links and paired agents keep working because their hashed credentials are
  stored in the database. Only a job that was mid-scan can time out; the teacher starts
  again.
- Check `sudo journalctl -u kaksha-erp -n 80 --no-pager` for `upgraded schema` and
  `curl -fsS https://erp.yourschool.example/api/health`.

Rollback if the new version fails:

1. `sudo -u kaksha git checkout <previous-commit> && sudo -u kaksha npm ci --include=dev && sudo -u kaksha npm run build && sudo systemctl restart kaksha-erp`
   (works immediately when the schema did not change).
2. If the schema changed and the old code refuses it, restore the dump taken just before
   the update (section 3) and check out the matching previous commit. Data recorded after
   the dump is lost in that case, which is why the dump is taken right before restarting.

## 5. School camera agent (mini PC)

The agent is the Python program in [`face-service/`](../face-service/README.md). It runs on
a small always-on mini PC at school that can reach both the existing IP/CCTV camera and the
internet. It needs no inbound firewall rule.

### Install once (Windows 10/11 mini PC)

1. Install **Python 3.11 or 3.12 (64-bit)** from python.org (tick "Add python.exe to PATH").
   MediaPipe wheels are not reliably available for newer Python versions.
2. Copy the `face-service` folder to `C:\kaksha\face-service`.
3. In PowerShell:

   ```powershell
   cd C:\kaksha\face-service
   py -3.12 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install --upgrade pip
   .\.venv\Scripts\pip.exe install -r requirements.txt
   .\.venv\Scripts\python.exe download_models.py
   ```

   The last command downloads the two OpenCV Zoo models into `models\` (about 40 MB). This
   is the only step that needs to fetch models; the agent itself only contacts your ERP.
4. Test the camera from VLC or `ffplay` on the mini PC with the RTSP URL before starting
   the agent. Use a read-only camera account and the camera's **sub-stream** (H.264,
   640–704 px wide, 10–15 fps). Keep camera credentials only in the local `.env`.

### Configure and pair

```powershell
cd C:\kaksha\face-service
Copy-Item .env.example .env
notepad .env
```

Set `ERP_URL=https://erp.yourschool.example`, `SCHOOL_CAMERA_URL=rtsp://...`, and paste the
one-time pairing code into `KIOSK_PAIRING_CODE`. Then:

1. In the office portal open **Staff attendance → School camera kiosks → Add kiosk**.
2. Copy the **kiosk browser link** and open it once in Chrome/Edge on the **school kiosk
   computer** (not on a teacher's personal phone or laptop). That browser is now the kiosk.
3. Put the dialog's **pairing code** into `KIOSK_PAIRING_CODE` in `C:\kaksha\face-service\.env`
   and start the agent once:

   ```powershell
   .\.venv\Scripts\python.exe agent.py
   ```

   It exchanges the code for a device token and saves it in `agent-state.json` in the same
   folder. Remove the `KIOSK_PAIRING_CODE=` value from `.env` afterwards. On later restarts
   the agent reuses the saved token.
4. Refresh **School camera kiosks**. The kiosk should show **Online** and a recent heartbeat
   within about 15 seconds. Both setup codes expire after 30 minutes; if they expire use
   **New setup codes** and repeat (that also invalidates the old kiosk link and agent token).

Run it automatically at boot with Task Scheduler. Create a small wrapper
`C:\kaksha\face-service\run-agent.cmd`:

```bat
@echo off
cd /d C:\kaksha\face-service
.venv\Scripts\python.exe agent.py >> agent.log 2>&1
```

Then run in an Administrator command prompt:

```bat
schtasks /Create /TN "Kaksha Camera Agent" /TR "C:\kaksha\face-service\run-agent.cmd" /SC ONSTART /RU SYSTEM /RL HIGHEST /F
schtasks /Run /TN "Kaksha Camera Agent"
```

Check `C:\kaksha\face-service\agent.log` for pairing, camera and job messages. The log
never contains the RTSP password, pairing code or device token.

On a Linux mini PC, install into `/opt/kaksha-agent` the same way (venv, models, `.env`) and
use [`kaksha-agent.service`](kaksha-agent.service).

### Kiosk computer

- Use a school-owned PC/tablet browser in kiosk/full-screen mode at the staff entrance.
- Open the office's **kiosk browser link** once. The key is stored in that browser's site
  data; do not clear site data and do not share the link outside the school.
- Keep the kiosk computer's screen locked when unattended; teachers sign in with their own
  account for each check and sign out afterwards.
- If the kiosk PC is replaced, lost or its browser data is cleared, use **New setup codes**
  in the office portal and open the new link on that PC; the camera agent must then be
  paired again with the new pairing code.
- **Revoke** a kiosk immediately if the PC or mini PC is lost or compromised. Its link,
  agent token and unfinished face checks stop at once.

## 6. Go-live verification checklist

- [ ] `https://erp.example/api/health` returns `{"ok":true,...}` with a valid certificate.
- [ ] `DEMO_MODE` and `VITE_DEMO_MODE` are not set; the login page shows no demo details.
- [ ] Sample platform/school admin passwords are changed or sample schools suspended.
- [ ] Staff face attendance is switched on only for schools that want it
      (**Platform → school → Modules**); with it off, manual staff attendance works.
- [ ] School office can mark staff attendance manually and approve a half-day request.
- [ ] Kiosk shows Camera online in the office portal; **My attendance** on the kiosk PC shows
      the school kiosk name and the check-in button.
- [ ] A teacher opens **My attendance** on their personal phone: history and half-day
      requests work, there is **no** face setup or check-in button.
- [ ] A teacher sets up face attendance at the kiosk, checks in and checks out; a screenshot
      or printed photo at the camera fails; a colleague's face fails.
- [ ] Unplug the camera (or stop the agent): within about 45 seconds the office shows the
      kiosk offline and kiosk face check-in is paused; manual marking and all other ERP
      pages keep working.
- [ ] Shut down the school admin PC: the cloud ERP and kiosk face check-in still work.
- [ ] Revoke a test kiosk: its browser link and agent stop working immediately; create a new
      kiosk for production.
- [ ] Daily backup runs and has been restore-tested.
- [ ] Face-data consent, privacy notice and staff deletion requests are handled per school
      policy.

## 7. Troubleshooting

| Symptom in office portal | Check |
| --- | --- |
| Kiosk created but agent never appears | Pairing code wrong/expired (30 min). Use **New setup codes**. Check `agent.log`; confirm the mini PC can reach `https://erp...` and its clock is correct. |
| Agent paired, camera offline | `SCHOOL_CAMERA_URL` credentials/stream path; test with VLC/ffplay from the mini PC. Check RTSP port 554 on the school LAN, camera stream is H.264 sub-stream, and only one viewer login is allowed if the camera has a session limit. |
| Camera shows error | Read `cameraDetail` in the kiosk table: it names the local problem (missing `cv2`/MediaPipe/models, no camera address). Re-run the install steps. |
| Face checks fail as "not live" | Teacher must face the camera with good light, blink once and turn in the shown direction within the countdown. A camera aimed too far away or at a steep angle will not see eye/head landmarks. |
| Browser shows "not linked to active kiosk" | Open the latest kiosk link from the office on that browser, or issue new setup codes. |
| Agent logs `[auth] ... not paired or revoked` | The kiosk was revoked or reset. The office must issue new setup codes; update `KIOSK_PAIRING_CODE` and restart the agent. |
| `API` will not start after update | `journalctl -u kaksha-erp -n 100`. A database newer than the code needs the matching app version; an old schema migrates automatically. For a TLS chain error, set `DATABASE_SSL_CA`/`PGSSLROOTCERT` to the provider's CA certificate rather than disabling verification. |

## 8. Operating notes

- Persistence sends only the rows and sessions that changed, in one transaction per batch.
  Writes for different schools persist concurrently while the same school's writes stay in
  capture order; platform/global writes are exclusive, and a failed batch is retained and
  merged into the next save. Avoid bulk imports during peak arrival time.
- Health endpoint: `/api/health` (checks PostgreSQL). Service logs: `journalctl -u kaksha-erp -f`.
- Node/Express rate limits are per client IP and per process. The API takes a PostgreSQL
  advisory lock at startup, so a second replica against the same database fails fast rather
  than diverging; do not put two API processes behind a load balancer. `TRUST_PROXY=1`
  behind Caddy makes the limits use the real browser/school IP rather than the proxy's.
  In-memory counter maps are bounded (`RATE_LIMIT_MAX_KEYS`, default 50,000) and swept
  every minute.
- Keep one HTTPS origin for the web app and API (`ALLOWED_ORIGINS` matches it). An empty
  `ALLOWED_ORIGINS` in production is same-origin only, not "allow all". No school
  router port-forwarding is needed for the ERP or the camera.
- Logs are structured JSON lines (`journalctl -u kaksha-erp -o cat`); keep the
  `X-Request-Id` from an error message when asking for support. The request ID is safe to
  share, while `.env` values and service-account JSON are not.
- Timeout order: database connect 15 s → API request 20 s (`API_REQUEST_TIMEOUT_MS`) →
  browser client 25 s. Keep the browser timeout above the API timeout.

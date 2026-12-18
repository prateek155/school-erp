# School attendance camera agent

This is the school-side companion to the cloud Kaksha ERP. It runs on a small always-on
mini PC at the school and reads the school's **existing IP/CCTV camera over RTSP**. It is
not a web server: the school opens no inbound ports, and the cloud ERP never connects into
the school network.

## How a face check works

1. A teacher signs in on the **school kiosk browser** (activated with the office's kiosk
   link) and presses **Check in** / **Check out** / **Set up face attendance**.
2. The cloud ERP creates one short-lived job bound to that teacher and kiosk. The job
   carries only a random liveness action (blink + turn left or right) and its remaining
   lifetime. The agent never receives the teacher's face template.
3. The agent polls for the next job, reads a short clip (about 5 seconds) from the school
   camera, and runs MediaPipe Face Mesh and OpenCV YuNet + SFace locally.
4. The agent posts back only liveness flags and one averaged 128-number embedding. **Camera
   frames never leave this computer and are never written to disk.** They exist as numpy
   arrays in memory for the one job and are discarded immediately afterwards.
5. The cloud ERP checks liveness, matches the embedding with the signed-in teacher's stored
   template, and records attendance. A photo, video replay or a colleague's face fails.

If the camera, MediaPipe or the agent is unavailable, face check-in is paused and the
office marks attendance manually. The rest of the cloud ERP is unaffected. If the platform
owner switches Staff face attendance off for the school, the agent receives
`module_disabled`, keeps its saved pairing token and pauses (logging once) until the module
is turned back on or the kiosk is revoked.

Agent endpoints used on the ERP (all outbound HTTPS, JSON):

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/agent/pair` | Exchange the one-time office pairing code for a device token. |
| `POST` | `/api/agent/heartbeat` | Report camera/engine status and refresh the "online" badge. |
| `POST` | `/api/agent/next-job` | Claim the next pending one-time job for this kiosk. |
| `POST` | `/api/agent/jobs/:id/result` | Report liveness + averaged embedding (idempotent). |

## Install (Windows mini PC example)

Use **Python 3.11 or 3.12 (64-bit)**; MediaPipe wheels are not reliably available for newer
Python versions. The agent needs a one-time internet connection to install packages and
download the models.

```powershell
cd C:\kaksha\face-service
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\python.exe download_models.py
```

`download_models.py` puts the YuNet detector and SFace recognizer in `models\` (about 40 MB).
They are not committed to git.

On Ubuntu/Debian:

```bash
cd /opt/kaksha-agent
python3.12 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
.venv/bin/python download_models.py
```

On Linux you may also need the system packages `python3-venv` and the OpenCV/FFmpeg runtime
libraries (for example `libgl1`, `libglib2.0-0`).

## Configure

Copy `.env.example` to `.env` and fill in:

| Variable | Meaning |
| --- | --- |
| `ERP_URL` | Your cloud ERP address, e.g. `https://erp.yourschool.example`. `https://` is required except for localhost testing. |
| `KIOSK_PAIRING_CODE` | One-time code from **Staff attendance → School camera kiosks** in the office portal. Remove it from `.env` after pairing. |
| `SCHOOL_CAMERA_URL` | RTSP URL of the existing school camera, using a read-only viewer account. Use the camera's H.264 **sub-stream** (typically 640–704 px wide). `0` selects a USB camera for a local test. |
| `RTSP_TRANSPORT` | `tcp` (default) or `udp`. TCP is more reliable on school Wi-Fi. |
| `KIOSK_AGENT_TOKEN` | Optional alternative to the saved token file for managed deployments. Do not set it together with a pairing code unless you intend to use the token directly. |
| `AGENT_STATE_FILE` | Where the device token is saved after pairing. Defaults to `agent-state.json` next to `agent.py`. |
| `FACE_MODELS_DIR` | Model folder. Defaults to `models/` next to `agent.py`. |
| `HEARTBEAT_SECONDS` | Heartbeat interval, default `15`. |
| `POLL_SECONDS` | Job poll interval, default `1`. |
| `CAPTURE_SECONDS` / `CAPTURE_FPS` | Camera clip length and sampling rate for one check (default `5.5`, `6`). |

The RTSP address and its password stay in this local `.env`; they are never sent to the
cloud ERP and are never logged. `agent-state.json` holds the paired device token — treat it
like a password file and never copy it into a git repository or ticket.

### Pairing

1. In the office portal open **Staff attendance → School camera kiosks → Add kiosk**.
2. Copy the **kiosk browser link** and open it once on the school kiosk computer.
3. Put the dialog's **pairing code** in `.env` and start the agent once:

   ```powershell
   .\.venv\Scripts\python.exe agent.py
   ```

   The agent exchanges the code for a device token and saves it in `agent-state.json`. The
   code is single-use and expires after 30 minutes by default. Remove `KIOSK_PAIRING_CODE`
   from `.env` after the first successful pairing; on restart the agent reuses the token.
4. In the office portal the kiosk should show **Online** and **Camera online** within about
   15 seconds.

Stop the agent with Ctrl+C. If the office uses **New setup codes** or **Revoke**, the old
token and kiosk link stop working immediately; the agent logs `[auth]` and waits for a new
pairing code.

### Start automatically

Windows Task Scheduler — create `C:\kaksha\face-service\run-agent.cmd`:

```bat
@echo off
cd /d C:\kaksha\face-service
.venv\Scripts\python.exe agent.py >> agent.log 2>&1
```

Then from an Administrator command prompt:

```bat
schtasks /Create /TN "Kaksha Camera Agent" /TR "C:\kaksha\face-service\run-agent.cmd" /SC ONSTART /RU SYSTEM /RL HIGHEST /F
schtasks /Run /TN "Kaksha Camera Agent"
```

Linux: use [`../deploy/kaksha-agent.service`](../deploy/kaksha-agent.service).

## Camera tips for real IP/CCTV cameras

- Ask the camera installer for a **read-only RTSP viewer account** (never the admin camera
  account) and the RTSP path for the sub-stream. Examples:
  - Hikvision: `rtsp://viewer:password@192.168.1.64:554/Streaming/Channels/102`
  - Dahua: `rtsp://viewer:password@192.168.1.108:554/cam/realmonitor?channel=1&subtype=1`
  - Generic ONVIF/RTSP: `rtsp://viewer:password@192.168.1.50:554/stream2`
- Reserve the camera's LAN IP (DHCP reservation) and keep port 554 open only on the school
  LAN. Never port-forward the camera to the internet.
- Point the camera so the teacher's face fills a reasonable part of the frame at the
  entrance, in fairly even light, without strong backlight from a window or door.
- The RGB camera must see the teacher's eyes and face direction; a ceiling camera looking
  only at the top of heads cannot check a blink or head turn.
- Test the stream from the mini PC with VLC or `ffplay` before configuring the agent. Some
  cameras allow only one or two simultaneous viewer sessions.

## Privacy and limits

- No photo, video clip or frame is written to disk or sent to the cloud ERP; only the
  averaged embedding leaves the mini PC, and only the ERP stores it in the teacher's
  template. The teacher can delete it from **My attendance** at any time; attendance history
  is kept.
- With `SCHOOL_CAMERA_URL=0` or a local video file, the same engine can be tested on a USB
  camera or a sample clip. For real use, only the school's paired IP/CCTV camera is
  connected to the kiosk key; a teacher's personal phone or laptop has no face check-in
  path at all.
- A normal RGB camera stops printed photos, phone screens and ordinary replay videos. It
  cannot reliably stop a sophisticated 3D mask; a depth camera would be needed for that.
- MediaPipe is mandatory. If it is missing, the agent starts and reports `Face engine not
  ready` in the heartbeat; face check-in stays paused rather than falling back to a
  photograph.
- `agent.py` writes a small log to stdout (use the wrapper above to keep it). It never logs
  tokens, pairing codes or the RTSP URL.

Full server, HTTPS, backup and update instructions are in
[`../deploy/README.md`](../deploy/README.md).

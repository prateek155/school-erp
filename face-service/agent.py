"""
Kaksha school attendance camera agent.

Runs on the small always-on mini PC at the school. It:
  1. pairs once with the cloud ERP using the office's one-time pairing code,
  2. sends a heartbeat (camera + engine status) every 15 seconds,
  3. polls the cloud ERP for the next one-time face job for this kiosk,
  4. reads the school's existing IP/CCTV camera over RTSP and runs MediaPipe liveness +
     YuNet/SFace embedding locally,
  5. posts back only liveness flags and one averaged embedding. Frames never leave this
     computer and are never written to disk.

The school opens no inbound ports: every connection goes outbound to the cloud ERP over
HTTPS. If this agent or the camera is off, the cloud ERP and every other school feature
keep working; only face check-in pauses, and the school office can mark attendance
manually.

Run:
    python agent.py

Configuration is read from environment variables or a local `.env` file (see
`.env.example`). Keep the pairing code and device token secret.
"""
from __future__ import annotations

import json
import os
import signal
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from camera import CameraError, SchoolCamera  # noqa: E402
from face_engine import EngineUnavailable, FaceEngine, FrameError  # noqa: E402

VERSION = "2.0.0"


def load_env_file(path: str) -> None:
    """Reads simple KEY=VALUE lines from a local .env without overwriting real environment variables."""
    if not os.path.isfile(path):
        return
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for raw in fh:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                    value = value[1:-1]
                if key:
                    os.environ.setdefault(key, value)
    except OSError as exc:
        print(f"[warn] could not read {path}: {exc}")


def _env_number(name: str, fallback: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.environ.get(name, "") or fallback)
    except ValueError:
        return fallback
    if not (value >= minimum and value <= maximum):
        return fallback
    return value


@dataclass
class Config:
    erp_url: str
    pairing_code: str
    agent_token: str
    state_file: str
    models_dir: str
    camera_url: str
    rtsp_transport: str
    heartbeat_seconds: float
    poll_seconds: float
    probe_seconds: float
    reconnect_seconds: float
    capture_seconds: float
    capture_fps: float
    http_timeout: float
    pair_retry_seconds: float

    @classmethod
    def from_env(cls) -> "Config":
        return cls(
            erp_url=(os.environ.get("ERP_URL") or "").strip().rstrip("/"),
            pairing_code=(os.environ.get("KIOSK_PAIRING_CODE") or "").strip(),
            agent_token=(os.environ.get("KIOSK_AGENT_TOKEN") or "").strip(),
            state_file=os.environ.get("AGENT_STATE_FILE") or os.path.join(HERE, "agent-state.json"),
            models_dir=os.environ.get("FACE_MODELS_DIR") or "",
            camera_url=(os.environ.get("SCHOOL_CAMERA_URL") or "").strip(),
            rtsp_transport=(os.environ.get("RTSP_TRANSPORT") or "tcp").strip().lower(),
            heartbeat_seconds=_env_number("HEARTBEAT_SECONDS", 15.0, 5.0, 120.0),
            poll_seconds=_env_number("POLL_SECONDS", 1.0, 0.5, 10.0),
            probe_seconds=_env_number("CAMERA_PROBE_SECONDS", 20.0, 5.0, 300.0),
            reconnect_seconds=_env_number("CAMERA_RECONNECT_SECONDS", 10.0, 3.0, 300.0),
            capture_seconds=_env_number("CAPTURE_SECONDS", 5.5, 3.0, 12.0),
            capture_fps=_env_number("CAPTURE_FPS", 6.0, 3.0, 12.0),
            http_timeout=_env_number("HTTP_TIMEOUT_SECONDS", 20.0, 5.0, 120.0),
            pair_retry_seconds=_env_number("PAIR_RETRY_SECONDS", 15.0, 5.0, 120.0),
        )


def validate_erp_url(url: str) -> str | None:
    """Returns an error message if the ERP address is missing or would send secrets in clear text."""
    if not url:
        return "Set ERP_URL to your cloud ERP address, for example https://erp.yourschool.example."
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return "ERP_URL must be a full URL such as https://erp.yourschool.example."
    if parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        return "ERP_URL must use https:// so the pairing code and device token are not sent in clear text."
    return None


class NetworkError(RuntimeError):
    """The cloud ERP could not be reached. No secrets are included in the message."""


class ApiError(RuntimeError):
    def __init__(self, message: str, status: int = 0, code: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.code = code


class Unauthorized(RuntimeError):
    """The stored device token is no longer valid (kiosk revoked, reset, or wrong token)."""


class TokenStore:
    """Stores only the paired kiosk identity and device token in a local file readable by this user."""

    def __init__(self, path: str) -> None:
        self.path = path

    def load(self) -> dict[str, str]:
        try:
            with open(self.path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict) and isinstance(data.get("deviceToken"), str):
                return {str(k): str(v) for k, v in data.items() if isinstance(v, (str, int, float))}
        except (OSError, ValueError):
            pass
        return {}

    def save(self, data: dict[str, str]) -> None:
        directory = os.path.dirname(os.path.abspath(self.path))
        os.makedirs(directory, exist_ok=True)
        tmp = f"{self.path}.tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh)
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, self.path)

    def clear(self) -> None:
        try:
            os.remove(self.path)
        except OSError:
            pass


def build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore[import-not-found]
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


class AttendanceAgent:
    def __init__(self, cfg: Config, camera: SchoolCamera, engine: FaceEngine, store: TokenStore) -> None:
        self.cfg = cfg
        self.camera = camera
        self.engine = engine
        self.store = store
        self.ssl_context = build_ssl_context()
        saved = store.load()
        self.token = cfg.agent_token or str(saved.get("deviceToken") or "")
        self.env_token = cfg.agent_token
        self.pairing_code = cfg.pairing_code
        self.identity = {k: str(saved.get(k, "")) for k in ("deviceId", "deviceName", "schoolName")}

        health = engine.health()
        self.engine_ready = bool(health.get("ready"))
        self.engine_reason = str(health.get("reason") or "")
        self.camera_status = "offline"
        self.camera_detail = "Not connected yet"
        self.last_status_sent: tuple[str, str] | None = None
        self.last_heartbeat = 0.0
        self.last_probe = 0.0
        self.next_camera_attempt = 0.0
        self.reconnect_delay = cfg.reconnect_seconds
        self.network_backoff = cfg.poll_seconds
        self.warned_unpaired = False
        self.warned_disabled = False
        self.stop_event = threading.Event()

    # ── HTTP to the cloud ERP ───────────────────────────────────────────────────────────
    def _post(self, path: str, body: dict[str, Any], token: str | None = None) -> Any:
        url = self.cfg.erp_url + path
        data = json.dumps(body).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": f"kaksha-camera-agent/{VERSION}",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(url, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=self.cfg.http_timeout, context=self.ssl_context) as response:
                payload = json.loads(response.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            try:
                payload = json.loads(exc.read().decode("utf-8") or "{}")
            except Exception:
                payload = {}
            error = payload.get("error") if isinstance(payload, dict) else None
            error = error if isinstance(error, dict) else {}
            raise ApiError(str(error.get("message") or f"The ERP answered HTTP {exc.code}."), exc.code, str(error.get("code") or "")) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", None) or exc
            raise NetworkError(f"Could not reach the cloud ERP ({reason}).") from None
        except ValueError:
            raise ApiError("The cloud ERP returned an unreadable response.") from None
        if not isinstance(payload, dict) or payload.get("ok") is not True:
            error = payload.get("error") if isinstance(payload, dict) else None
            error = error if isinstance(error, dict) else {}
            raise ApiError(str(error.get("message") or "The cloud ERP rejected the request."), 0, str(error.get("code") or ""))
        return payload.get("result")

    def _authed_post(self, path: str, body: dict[str, Any]) -> Any:
        try:
            return self._post(path, body, self.token)
        except ApiError as exc:
            if exc.status == 401 or exc.code == "unauthenticated":
                raise Unauthorized(str(exc)) from None
            raise

    # ── Pairing and heartbeat ───────────────────────────────────────────────────────────
    def _pair(self) -> bool:
        if not self.pairing_code:
            return False
        try:
            result = self._post("/api/agent/pair", {"code": self.pairing_code, "agentVersion": VERSION})
        except NetworkError as exc:
            print(f"[pair] {exc}")
            return False
        except ApiError as exc:
            if exc.code == "module_disabled":
                if not self.warned_disabled:
                    print(f"[pair] {exc} Face attendance is switched off for this school; waiting for the platform owner to enable it.")
                    self.warned_disabled = True
                return False
            print(f"[pair] Pairing was not accepted: {exc}")
            if exc.status == 429:
                return False
            # A used/expired code will not become valid again; keep retrying slowly in case
            # the office has just issued a new code and restarted the agent.
            return False
        token = str(result.get("deviceToken") or "")
        if not token:
            print("[pair] The cloud ERP did not return a device token.")
            return False
        self.token = token
        self.env_token = ""
        self.pairing_code = ""  # single use: never replay it on a later reconnect
        self.identity = {
            "deviceId": str(result.get("deviceId") or ""),
            "deviceName": str(result.get("deviceName") or ""),
            "schoolName": str(result.get("schoolName") or ""),
        }
        try:
            self.store.save({"deviceToken": token, **self.identity})
        except OSError as exc:
            # Without a saved token the agent can still work until it restarts, but the
            # operator must fix the path or it will need a new pairing code after restart.
            print(f"[pair] Warning: could not save the device token to {self.cfg.state_file}: {exc}")
        print(f"[pair] Paired with '{self.identity['deviceName']}' at {self.identity['schoolName']}.")
        self.warned_unpaired = False
        self.warned_disabled = False
        self.last_heartbeat = 0.0
        self.last_status_sent = None
        self.next_camera_attempt = 0.0
        self.reconnect_delay = self.cfg.reconnect_seconds
        return True

    def _status_payload(self) -> dict[str, str]:
        if not self.engine_ready:
            detail = f"Face engine not ready: {self.engine_reason or 'check the agent install'}"
            return {"cameraStatus": "error", "cameraDetail": detail[:200], "agentVersion": VERSION}
        if not self.camera.configured:
            return {"cameraStatus": "offline", "cameraDetail": "No school camera address is configured on the agent.", "agentVersion": VERSION}
        return {"cameraStatus": self.camera_status, "cameraDetail": self.camera_detail[:200], "agentVersion": VERSION}

    def _heartbeat(self) -> None:
        payload = self._status_payload()
        self._authed_post("/api/agent/heartbeat", payload)
        self.last_heartbeat = time.monotonic()
        self.last_status_sent = (payload["cameraStatus"], payload["cameraDetail"])

    def _drop_token(self, reason: str) -> None:
        print(f"[auth] {reason}")
        print("[auth] The kiosk browser link and agent token have been reset or revoked. Ask the school office to issue new setup codes, then start the agent with the new KIOSK_PAIRING_CODE.")
        self.token = ""
        self.env_token = ""
        self.store.clear()
        self.camera.close()
        self.last_heartbeat = 0.0
        self.last_status_sent = None
        self.last_probe = 0.0
        self.next_camera_attempt = 0.0
        self.warned_unpaired = False
        self.warned_disabled = False

    # ── Camera state ────────────────────────────────────────────────────────────────────
    def _camera_down(self, detail: str, status: str = "offline") -> None:
        self.camera.close()
        changed = (self.camera_status, self.camera_detail) != (status, detail)
        self.camera_status = status
        self.camera_detail = detail[:200]
        self.last_probe = 0.0
        if changed:
            print(f"[camera] {self.camera_status}: {self.camera_detail}")

    def _try_open_camera(self, now: float) -> None:
        try:
            self.camera.open()
            self.camera.probe()
        except CameraError as exc:
            self._camera_down(str(exc))
            self.next_camera_attempt = now + self.reconnect_delay
            self.reconnect_delay = min(30.0, self.reconnect_delay * 1.5)
            return
        self.camera_status = "online"
        self.camera_detail = "RTSP stream connected"
        self.last_probe = now
        self.reconnect_delay = self.cfg.reconnect_seconds
        self.next_camera_attempt = 0.0
        print("[camera] online: school camera stream connected")

    def _maintain_camera(self, now: float) -> None:
        if not self.engine_ready:
            return
        if not self.camera.configured:
            self._camera_down("No school camera address is configured on the agent.")
            return
        if self.camera.is_open:
            if now - self.last_probe >= self.cfg.probe_seconds:
                try:
                    self.camera.probe()
                    self.last_probe = now
                    if self.camera_status != "online":
                        self.camera_status = "online"
                        self.camera_detail = "RTSP stream connected"
                except CameraError as exc:
                    self._camera_down(str(exc))
                    self.next_camera_attempt = now + self.cfg.reconnect_seconds
                    self.reconnect_delay = self.cfg.reconnect_seconds
            return
        if now >= self.next_camera_attempt:
            self._try_open_camera(now)

    # ── Jobs ────────────────────────────────────────────────────────────────────────────
    def _report(self, job_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        path = "/api/agent/jobs/" + urllib.parse.quote(job_id, safe="") + "/result"
        last_error: NetworkError | None = None
        for attempt in range(3):
            try:
                result = self._authed_post(path, payload)
                return result if isinstance(result, dict) else {}
            except NetworkError as exc:
                last_error = exc
                if attempt < 2 and self.stop_event.wait(min(4.0, 1.0 * (2 ** attempt))):
                    break
        if last_error is not None:
            raise last_error
        return {}

    def _handle_job(self, job: dict[str, Any]) -> None:
        job_id = str(job.get("id") or "")
        action = str(job.get("action") or "")
        purpose = str(job.get("purpose") or "check")
        if not job_id:
            return
        try:
            remaining_ms = float(job.get("expiresInMs") or 0)
        except (TypeError, ValueError):
            remaining_ms = 0.0
        print(f"[job] {job_id} ({purpose}) picked up with {max(0.0, remaining_ms / 1000.0):.1f}s left")

        def fail(reason: str) -> dict[str, Any]:
            return self._report(job_id, {"live": False, "blink": False, "turn": False, "faces": 0, "reason": reason[:160]})

        if not self.engine_ready:
            self._finish(job_id, fail("Face liveness is not available on the school camera agent. Ask the school office to mark attendance manually."))
            return
        remaining_seconds = remaining_ms / 1000.0
        capture_seconds = min(self.cfg.capture_seconds, remaining_seconds - 1.0)
        if remaining_seconds < 2.0 or capture_seconds < 1.0:
            self._finish(job_id, fail("The face check timed out before the camera could start. Start again at the kiosk."))
            return

        now = time.monotonic()
        if not self.camera.is_open:
            if now >= self.next_camera_attempt:
                self._try_open_camera(now)
            if not self.camera.is_open:
                self._finish(job_id, fail("The school camera is not reachable right now. Ask the school office to mark attendance manually."))
                return

        frames: list[Any] | None = None
        try:
            frames = self.camera.capture(capture_seconds, self.cfg.capture_fps)
            result = self.engine.analyse_capture(frames, action)
        except CameraError as exc:
            self._camera_down(str(exc))
            self.next_camera_attempt = time.monotonic() + self.cfg.reconnect_seconds
            self.reconnect_delay = self.cfg.reconnect_seconds
            self._finish(job_id, fail(f"The school camera stopped while checking. Ask the school office to mark attendance manually."))
            return
        except EngineUnavailable as exc:
            self.engine_ready = False
            self.engine_reason = str(exc)
            self._finish(job_id, fail("Face liveness is not available on the school camera agent. Ask the school office to mark attendance manually."))
            return
        except FrameError as exc:
            self._finish(job_id, fail(str(exc)))
            return
        except Exception as exc:  # keep the agent alive; log locally without frames
            print(f"[job] {job_id} local analysis failed: {type(exc).__name__}: {exc}")
            self._finish(job_id, fail("The face check could not be completed on the school camera. Try again or ask the office."))
            return
        finally:
            frames = None  # frames stay in memory for this one job and are dropped now

        if result.get("live") is True and isinstance(result.get("embedding"), list):
            # Only liveness flags and the averaged embedding leave this computer. Never frames.
            payload = {
                "live": True,
                "blink": bool(result.get("blink")),
                "turn": bool(result.get("turn")),
                "faces": int(result.get("faces") or 0),
                "samples": int(result.get("samples") or 0),
                "quality": float(result.get("quality") or 0.0),
                "embedding": result["embedding"],
                "reason": "",
            }
        else:
            payload = {
                "live": False,
                "blink": bool(result.get("blink")),
                "turn": bool(result.get("turn")),
                "faces": int(result.get("faces") or 0),
                "reason": str(result.get("reason") or "Liveness check failed."),
            }
        self._finish(job_id, self._report(job_id, payload))

    @staticmethod
    def _finish(job_id: str, reported: dict[str, Any]) -> None:
        status = str(reported.get("status") or "unknown")
        error = str(reported.get("error") or "")
        if status == "completed":
            result = reported.get("result") if isinstance(reported.get("result"), dict) else {}
            print(f"[job] {job_id} completed: {result.get('kind', 'done')}")
        else:
            print(f"[job] {job_id} {status}: {error or 'not completed'}")

    # ── Main loop ───────────────────────────────────────────────────────────────────────
    def _sleep(self, seconds: float) -> None:
        self.stop_event.wait(max(0.1, seconds))

    def run(self) -> None:
        print(f"[agent] Kaksha school camera agent {VERSION} starting")
        print(f"[agent] Cloud ERP: {urllib.parse.urlparse(self.cfg.erp_url).scheme}://{urllib.parse.urlparse(self.cfg.erp_url).netloc or '(not set)'}")
        health = self.engine.health()
        if self.engine_ready:
            print("[agent] Face engine ready (MediaPipe liveness + YuNet/SFace).")
        else:
            print(f"[agent] Face engine NOT ready: {self.engine_reason} -- liveness is mandatory, so face check-in stays paused.")
        if self.identity.get("deviceName"):
            print(f"[agent] Paired as '{self.identity['deviceName']}' at {self.identity.get('schoolName', 'school')}.")
        if not self.token and not self.pairing_code:
            print("[agent] Not paired yet. Set KIOSK_PAIRING_CODE to the one-time code from the school office (Staff attendance → School camera kiosks).")

        while not self.stop_event.is_set():
            if not self.token:
                if self.pairing_code and self._pair():
                    continue
                if not self.pairing_code and not self.warned_unpaired:
                    print("[agent] Waiting for a pairing code. Ask the school office to create or reset a kiosk, then set KIOSK_PAIRING_CODE and restart the agent.")
                    self.warned_unpaired = True
                self._sleep(self.cfg.pair_retry_seconds)
                continue

            try:
                now = time.monotonic()
                self._maintain_camera(now)
                payload = self._status_payload()
                if now - self.last_heartbeat >= self.cfg.heartbeat_seconds or self.last_status_sent != (payload["cameraStatus"], payload["cameraDetail"]):
                    self._heartbeat()
                job = self._authed_post("/api/agent/next-job", {})
                self.network_backoff = self.cfg.poll_seconds
                self.warned_disabled = False
                if isinstance(job, dict) and job.get("id"):
                    self._handle_job(job)
                    continue
                self._sleep(self.cfg.poll_seconds)
            except Unauthorized as exc:
                self._drop_token(str(exc))
                self._sleep(self.cfg.pair_retry_seconds)
            except NetworkError as exc:
                print(f"[net] {exc} Retrying in {self.network_backoff:.0f}s.")
                self._sleep(self.network_backoff)
                self.network_backoff = min(30.0, max(self.cfg.poll_seconds, self.network_backoff * 2.0))
            except ApiError as exc:
                if exc.status == 429:
                    self._sleep(5.0)
                elif exc.code == "module_disabled":
                    if not self.warned_disabled:
                        print(f"[api] {exc} Face attendance is switched off for this school; the agent keeps its pairing and pauses until it is enabled again.")
                        self.warned_disabled = True
                    self._sleep(self.cfg.pair_retry_seconds)
                else:
                    print(f"[api] {exc}")
                    self._sleep(3.0)
            except KeyboardInterrupt:
                break
        self.camera.close()
        print("[agent] Stopped. Camera closed.")

    def stop(self) -> None:
        self.stop_event.set()


def main() -> int:
    load_env_file(os.path.join(HERE, ".env"))
    cfg = Config.from_env()
    problem = validate_erp_url(cfg.erp_url)
    if problem:
        print(f"[agent] {problem}")
        return 2
    engine = FaceEngine(cfg.models_dir or None)
    if not engine.liveness_ready or not engine.models_ready:
        # Do not download models on the job; the install step downloads them so an offline
        # mini PC never stalls here. The agent still starts and reports a clear error.
        print(f"[agent] Face engine is not ready: {engine.health()['reason']}")
    camera = SchoolCamera(cfg.camera_url, transport=cfg.rtsp_transport, capture_seconds=cfg.capture_seconds, capture_fps=cfg.capture_fps)
    agent = AttendanceAgent(cfg, camera, engine, TokenStore(cfg.state_file))

    def handle_signal(_signum: int, _frame: Any) -> None:
        agent.stop()

    for name in ("SIGINT", "SIGTERM"):
        sig = getattr(signal, name, None)
        if sig is not None:
            try:
                signal.signal(sig, handle_signal)
            except (ValueError, OSError):
                pass
    try:
        agent.run()
    except KeyboardInterrupt:
        agent.stop()
    finally:
        camera.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

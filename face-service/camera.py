"""
School camera reader for the Kaksha attendance agent.

Reads the school's existing IP/CCTV camera over RTSP (OpenCV/FFmpeg) or a local USB
camera / video file for testing. Frames exist only as numpy arrays in memory for one
short-lived face job and are discarded immediately afterwards: nothing is recorded to
disk, and the camera is never exposed on an inbound port by this code.
"""
from __future__ import annotations

import os
import time
from typing import Any

try:
    import cv2
    import numpy as np
except Exception as exc:  # pragma: no cover - reported through the agent heartbeat
    cv2 = None  # type: ignore[assignment]
    np = None  # type: ignore[assignment]
    _CV_ERROR = f"OpenCV could not be loaded: {exc}"
else:
    _CV_ERROR = ""

MAX_FRAME_WIDTH = 640
MAX_CAPTURE_FRAMES = 40


class CameraError(RuntimeError):
    """The camera could not be read. The message is safe to show; it never contains the URL."""


class SchoolCamera:
    def __init__(self, source: str, transport: str = "tcp", capture_seconds: float = 5.5, capture_fps: float = 6.0) -> None:
        self.source = (source or "").strip()
        self.transport = transport if transport in ("tcp", "udp") else "tcp"
        self.capture_seconds = capture_seconds
        self.capture_fps = capture_fps
        self._cap: Any = None
        self._last_frame_at = 0.0

    @property
    def configured(self) -> bool:
        return bool(self.source)

    @property
    def is_open(self) -> bool:
        try:
            return self._cap is not None and bool(self._cap.isOpened())
        except Exception:
            return False

    def _capture_source(self) -> Any:
        # A bare number selects a local USB camera; anything else is a URL/path.
        if self.source.isdigit():
            return int(self.source)
        return self.source

    def open(self) -> None:
        if cv2 is None:
            raise CameraError(_CV_ERROR)
        if not self.configured:
            raise CameraError("No school camera address is configured (set SCHOOL_CAMERA_URL).")
        self.close()
        is_rtsp = self.source.lower().startswith(("rtsp://", "rtsps://"))
        if is_rtsp:
            # Prefer TCP for RTSP so packet loss on school Wi-Fi does not turn into smeared frames.
            os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", f"rtsp_transport;{self.transport}")
        source = self._capture_source()
        cap = None
        try:
            if is_rtsp:
                params: list[int] = []
                for name, value in (("CAP_PROP_OPEN_TIMEOUT_MSEC", 8000), ("CAP_PROP_READ_TIMEOUT_MSEC", 8000)):
                    code = getattr(cv2, name, None)
                    if isinstance(code, int):
                        params.extend([code, value])
                try:
                    cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG, params) if params else cv2.VideoCapture(source, cv2.CAP_FFMPEG)
                except Exception:
                    cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG)
            else:
                cap = cv2.VideoCapture(source)
        except Exception as exc:
            raise CameraError(f"The camera could not be opened: {type(exc).__name__}.") from None
        if cap is None or not cap.isOpened():
            if cap is not None:
                try:
                    cap.release()
                except Exception:
                    pass
            if is_rtsp:
                raise CameraError("The school camera stream could not be opened. Check the RTSP address, camera credentials and network.")
            raise CameraError("The school camera could not be opened. Check that the camera is connected.")
        try:
            code = getattr(cv2, "CAP_PROP_BUFFERSIZE", None)
            if isinstance(code, int):
                cap.set(code, 1)
        except Exception:
            pass
        self._cap = cap
        self._last_frame_at = 0.0

    def close(self) -> None:
        cap = self._cap
        self._cap = None
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass

    def _read_raw(self) -> Any:
        if not self.is_open:
            raise CameraError("The school camera is not connected.")
        try:
            ok, frame = self._cap.read()
        except Exception as exc:
            raise CameraError(f"The school camera stream failed: {type(exc).__name__}.") from None
        if not ok or frame is None or getattr(frame, "size", 0) == 0:
            raise CameraError("The school camera stopped sending video.")
        self._last_frame_at = time.monotonic()
        return frame

    @staticmethod
    def _prepare(frame: Any) -> Any:
        """Downscale a copy for MediaPipe/SFace so a 1080p CCTV stream does not overload the mini PC."""
        h, w = frame.shape[:2]
        if w > MAX_FRAME_WIDTH:
            scale = MAX_FRAME_WIDTH / float(w)
            frame = cv2.resize(frame, (MAX_FRAME_WIDTH, max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
        return frame.copy()

    def probe(self) -> None:
        """Confirms the stream is alive by reading and immediately discarding one frame."""
        frame = self._read_raw()
        del frame

    def capture(self, seconds: float, fps: float) -> list[Any]:
        """Reads a short clip of downscaled BGR frames for one live face check.

        The caller passes the returned list straight to the engine and drops it. Nothing
        is written to disk here or by the engine.
        """
        if not self.is_open:
            raise CameraError("The school camera is not connected.")
        seconds = max(1.0, float(seconds))
        fps = min(12.0, max(2.0, float(fps)))
        interval = 1.0 / fps
        # Drop buffered frames first so the teacher is not looking at a picture from several
        # seconds ago when the blink/head-turn instruction starts.
        for _ in range(2):
            self._read_raw()
        frames: list[Any] = []
        started = time.monotonic()
        deadline = started + seconds
        next_at = started
        while time.monotonic() < deadline and len(frames) < MAX_CAPTURE_FRAMES:
            raw = self._read_raw()
            now = time.monotonic()
            if now >= next_at:
                frames.append(self._prepare(raw))
                next_at = now + interval
        if len(frames) < 6:
            raise CameraError("The school camera sent too few frames for a live face check.")
        return frames

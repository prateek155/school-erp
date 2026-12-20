"""
Face engine for the Kaksha school attendance camera agent.

- YuNet finds the face and its five landmarks for alignment.
- SFace turns the aligned face into a 128-number embedding.
- MediaPipe Face Mesh supplies the eye and head landmarks used for liveness.
- Liveness requires a real blink AND a head turn in the direction the ERP asked for.

A still photograph cannot blink. A replayed video would have to contain the exact random
blink/turn sequence requested seconds earlier. This is strong for a normal RGB camera; it
is not a defence against a sophisticated 3D mask. Use a depth camera if the school needs
that level of anti-spoofing.

The engine never stores frames. In the agent, frames are decoded from the school's
IP/CCTV camera in memory, analysed for one short-lived job, and discarded. Only the
averaged SFace embedding is returned to the cloud ERP, which does the identity match.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import math
import os
import shutil
import threading
import urllib.request
from typing import Any

import numpy as np

try:
    import cv2
except Exception as exc:  # pragma: no cover - reported through /health
    cv2 = None  # type: ignore[assignment]
    _CV_ERROR = f"OpenCV could not be loaded: {exc}"
else:
    _CV_ERROR = ""

try:
    import mediapipe as mp
except Exception as exc:  # pragma: no cover - reported through /health
    mp = None  # type: ignore[assignment]
    _MP_ERROR = f"MediaPipe could not be loaded: {exc}"
else:
    _MP_ERROR = ""

YUNET_URL = "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
SFACE_URL = "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"

# Pinned SHA-256 digests of the exact OpenCV Zoo model files above. Both downloads and
# existing files on disk are verified before the models are loaded.
YUNET_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
SFACE_SHA256 = "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
MODEL_DOWNLOAD_TIMEOUT_SECONDS = 120

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_MODELS = os.path.join(HERE, "models")

# MediaPipe Face Mesh indexes.
LEFT_EYE = [33, 160, 158, 133, 153, 144]
RIGHT_EYE = [362, 385, 387, 263, 373, 380]
FACE_LEFT = 234
FACE_RIGHT = 454
NOSE_TIP = 1

BLINK_CLOSED = 0.19
BLINK_OPEN = 0.23
TURN_THRESHOLD = 0.15
MIN_FRAMES = 6
MAX_FRAMES = 40
ACTIONS = ("blink_turn_left", "blink_turn_right")


class EngineUnavailable(RuntimeError):
    pass


class FrameError(ValueError):
    pass


def _distance(a: Any, b: Any) -> float:
    return math.hypot(a.x - b.x, a.y - b.y)


def _ear(landmarks: Any, indexes: list[int]) -> float:
    p = [landmarks[i] for i in indexes]
    vertical = _distance(p[1], p[5]) + _distance(p[2], p[4])
    horizontal = _distance(p[0], p[3])
    return vertical / (2 * horizontal + 1e-6)


def _yaw(landmarks: Any) -> float:
    """Positive means the nose moved toward the raw image's right side."""
    left = landmarks[FACE_LEFT]
    right = landmarks[FACE_RIGHT]
    nose = landmarks[NOSE_TIP]
    mid = (left.x + right.x) / 2
    half = abs(right.x - left.x) / 2
    return (nose.x - mid) / (half + 1e-6)


def decode_frames(frames: Any) -> list[Any]:
    if not isinstance(frames, list):
        raise FrameError("frames must be a list of JPEG data URLs")
    if len(frames) < MIN_FRAMES or len(frames) > MAX_FRAMES:
        raise FrameError(f"send between {MIN_FRAMES} and {MAX_FRAMES} frames")
    decoded = []
    for item in frames:
        if not isinstance(item, str):
            raise FrameError("every frame must be a JPEG data URL")
        payload = item.split(",", 1)[1] if "," in item else item
        try:
            raw = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise FrameError("a frame was not valid base64") from exc
        if len(raw) > 600_000:
            raise FrameError("a frame was too large")
        image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR) if cv2 is not None else None
        if image is None:
            raise FrameError("a frame could not be decoded as an image")
        decoded.append(image)
    return decoded


class FaceEngine:
    def __init__(self, models_dir: str | None = None) -> None:
        self.models_dir = models_dir or os.environ.get("FACE_MODELS_DIR") or DEFAULT_MODELS
        self.yunet_path = os.path.join(self.models_dir, "face_detection_yunet_2023mar.onnx")
        self.sface_path = os.path.join(self.models_dir, "face_recognition_sface_2021dec.onnx")
        self._lock = threading.Lock()
        self._detector = None
        self._recognizer = None
        self._verified_models: set[str] = set()

    # ── readiness ──────────────────────────────────────────────────────────
    @property
    def cv_ready(self) -> bool:
        return cv2 is not None and np is not None

    @property
    def liveness_ready(self) -> bool:
        return mp is not None

    @property
    def models_ready(self) -> bool:
        return os.path.isfile(self.yunet_path) and os.path.isfile(self.sface_path)

    def health(self) -> dict[str, Any]:
        reason = ""
        if not self.cv_ready:
            reason = _CV_ERROR
        elif not self.liveness_ready:
            reason = _MP_ERROR
        elif not self.models_ready:
            reason = "face models are not downloaded; run python download_models.py"
        return {
            "ok": True,
            "engine": "opencv-yunet-sface+mediapipe",
            "liveness": self.liveness_ready,
            "models": self.models_ready,
            "ready": self.cv_ready and self.liveness_ready and self.models_ready,
            "reason": reason,
        }

    def _ensure(self) -> None:
        if not self.cv_ready:
            raise EngineUnavailable(_CV_ERROR)
        if not self.liveness_ready:
            raise EngineUnavailable(_MP_ERROR + " Liveness is required, so face attendance is disabled until MediaPipe is installed.")
        self._ensure_models()
        if self._detector is None:
            self._detector = cv2.FaceDetectorYN.create(self.yunet_path, "", (320, 320), 0.75, 0.3, 5000)
        if self._recognizer is None:
            self._recognizer = cv2.FaceRecognizerSF.create(self.sface_path, "")

    @staticmethod
    def _sha256(path: str) -> str:
        digest = hashlib.sha256()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()

    def _download_verified(self, url: str, path: str, expected_sha256: str) -> None:
        tmp = f"{path}.part"
        try:
            with urllib.request.urlopen(url, timeout=MODEL_DOWNLOAD_TIMEOUT_SECONDS) as response, open(tmp, "wb") as out:
                shutil.copyfileobj(response, out, length=1024 * 1024)
            actual = self._sha256(tmp)
            if actual != expected_sha256:
                raise RuntimeError(
                    f"Refusing to use {os.path.basename(path)}: SHA-256 mismatch "
                    f"(expected {expected_sha256}, got {actual})."
                )
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)

    def _ensure_models(self) -> None:
        os.makedirs(self.models_dir, exist_ok=True)
        for url, path, expected in (
            (YUNET_URL, self.yunet_path, YUNET_SHA256),
            (SFACE_URL, self.sface_path, SFACE_SHA256),
        ):
            if path in self._verified_models and os.path.isfile(path):
                continue
            if os.path.isfile(path) and self._sha256(path) == expected:
                self._verified_models.add(path)
                continue
            self._download_verified(url, path, expected)
            self._verified_models.add(path)

    def download_models(self) -> list[str]:
        """Downloads the two OpenCV Zoo models. Safe to call repeatedly."""
        self._ensure_models()
        return [self.yunet_path, self.sface_path]

    # ── face detection and embedding ───────────────────────────────────────
    def _faces(self, image: Any) -> list[Any]:
        h, w = image.shape[:2]
        self._detector.setInputSize((w, h))
        _, faces = self._detector.detect(image)
        if faces is None:
            return []
        return sorted(faces, key=lambda f: float(f[2]) * float(f[3]), reverse=True)

    def _embedding(self, decoded: list[Any], analysis: dict[str, Any]) -> tuple[list[float] | None, int, float, int]:
        baseline = analysis["baseline"]
        candidates = [
            f for f in analysis["frames"]
            if f["faces"] == 1 and f["ear"] >= BLINK_OPEN and abs(f["yaw"] - baseline) <= 0.22
        ]
        if not candidates:
            candidates = [f for f in analysis["frames"] if f["faces"] == 1]
        # Spread the chosen frames across the clip instead of taking six identical neighbours.
        if len(candidates) > 6:
            step = max(1, len(candidates) // 6)
            candidates = candidates[::step][:6]
        vectors = []
        qualities = []
        max_faces = 1
        for item in candidates:
            image = decoded[item["index"]]
            faces = self._faces(image)
            max_faces = max(max_faces, len(faces))
            if len(faces) != 1:
                continue
            face = faces[0]
            aligned = self._recognizer.alignCrop(image, face)
            feature = self._recognizer.feature(aligned).flatten().astype(np.float32)
            norm = float(np.linalg.norm(feature))
            if norm <= 0:
                continue
            vectors.append(feature / norm)
            x, y, w, h = [max(0, int(v)) for v in face[:4]]
            crop = image[y:y + h, x:x + w]
            if crop.size:
                grey = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
                sharpness = float(cv2.Laplacian(grey, cv2.CV_64F).var())
                qualities.append(min(1.0, sharpness / 260.0))
        if not vectors:
            return None, 0, 0.0, max_faces
        mean = np.mean(np.stack(vectors), axis=0)
        norm = float(np.linalg.norm(mean))
        if norm <= 0:
            return None, 0, 0.0, max_faces
        return (mean / norm).astype(np.float32).tolist(), len(vectors), float(np.mean(qualities)) if qualities else 0.0, max_faces

    # ── liveness ───────────────────────────────────────────────────────────
    def _analyse(self, decoded: list[Any], action: str) -> dict[str, Any]:
        mesh = mp.solutions.face_mesh.FaceMesh(
            static_image_mode=False,
            max_num_faces=2,
            refine_landmarks=True,
            min_detection_confidence=0.5,
            min_tracking_confidence=0.5,
        )
        per_frame: list[dict[str, Any]] = []
        multiple_faces = False
        try:
            for index, image in enumerate(decoded):
                faces = self._faces(image)
                rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
                result = mesh.process(rgb)
                landmarks = result.multi_face_landmarks
                if not landmarks:
                    continue
                if len(landmarks) > 1:
                    multiple_faces = True
                    continue
                lm = landmarks[0].landmark
                ear = min(_ear(lm, LEFT_EYE), _ear(lm, RIGHT_EYE))
                yaw = _yaw(lm)
                per_frame.append({"index": index, "ear": ear, "yaw": yaw, "faces": len(faces)})
        finally:
            mesh.close()

        if len(per_frame) < 4:
            return {"live": False, "reason": "Face not found clearly in enough frames. Face the camera in good light.", "frames": per_frame, "baseline": 0.0, "blink": False, "turn": False}
        if multiple_faces:
            return {"live": False, "reason": "More than one face was visible. Only the teacher checking in should be in the picture.", "frames": per_frame, "baseline": 0.0, "blink": False, "turn": False}

        single = sum(1 for f in per_frame if f["faces"] == 1)
        if single < max(4, int(len(per_frame) * 0.7)):
            return {"live": False, "reason": "Keep one face in the frame for the whole check.", "frames": per_frame, "baseline": 0.0, "blink": False, "turn": False}

        baseline = float(np.median([f["yaw"] for f in per_frame[:3]]))
        closed = False
        blink = False
        for f in per_frame:
            if f["ear"] < BLINK_CLOSED:
                closed = True
            elif closed and f["ear"] > BLINK_OPEN:
                blink = True
                closed = False
        relative = [f["yaw"] - baseline for f in per_frame]
        max_rel = max(relative)
        min_rel = min(relative)
        # The browser preview is mirrored, so the teacher's left is a positive raw yaw.
        turn = max_rel >= TURN_THRESHOLD if action == "blink_turn_left" else min_rel <= -TURN_THRESHOLD

        if not blink and not turn:
            reason = "No blink or head turn was seen. A photograph cannot pass this check."
        elif not blink:
            reason = "No blink was seen. Blink once and try again."
        elif not turn:
            reason = "No head turn was seen. Follow the direction shown on screen."
        else:
            reason = ""
        return {
            "live": bool(blink and turn),
            "reason": reason,
            "frames": per_frame,
            "baseline": baseline,
            "blink": blink,
            "turn": turn,
            "yaw_max": round(max_rel, 3),
            "yaw_min": round(min_rel, 3),
        }

    # ── public operations ──────────────────────────────────────────────────
    def _check(self, decoded: list[Any], action: str) -> dict[str, Any]:
        """Runs liveness and builds one averaged embedding. Caller holds no frames after return."""
        if action not in ACTIONS:
            raise FrameError("unknown liveness action")
        if not isinstance(decoded, list) or len(decoded) < MIN_FRAMES:
            raise FrameError(f"the camera did not deliver enough frames (need at least {MIN_FRAMES})")
        if len(decoded) > MAX_FRAMES:
            decoded = decoded[-MAX_FRAMES:]
        with self._lock:
            self._ensure()
            analysis = self._analyse(decoded, action)
            if not analysis["live"]:
                return {
                    "live": False,
                    "reason": analysis["reason"],
                    "blink": analysis["blink"],
                    "turn": analysis["turn"],
                    "faces": 0,
                }
            embedding, samples, quality, faces = self._embedding(decoded, analysis)
            if embedding is None:
                return {
                    "live": False,
                    "reason": "A clear face could not be read. Try again in better light.",
                    "blink": analysis["blink"],
                    "turn": analysis["turn"],
                    "faces": faces,
                }
            return {
                "live": True,
                "reason": "",
                "embedding": embedding,
                "samples": samples,
                "quality": round(quality, 3),
                "faces": faces,
                "blink": analysis["blink"],
                "turn": analysis["turn"],
            }

    def analyse_capture(self, images: list[Any], action: str) -> dict[str, Any]:
        """Liveness + averaged embedding for camera frames already decoded in memory.

        The school agent calls this with frames read straight from the IP/CCTV camera. The
        result contains only liveness flags and one embedding, never image data.
        """
        return self._check(images, action)

    def enrol(self, frames: Any, action: str) -> dict[str, Any]:
        """Same as analyse_capture, for JPEG data URLs (kept for local diagnostics)."""
        if action not in ACTIONS:
            raise FrameError("unknown liveness action")
        return self._check(decode_frames(frames), action)

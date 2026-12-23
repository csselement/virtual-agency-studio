#!/usr/bin/env python3
"""Loopback-only YuNet + SFace identity evaluator for VAS."""

import base64
import json
import os
import hashlib
from threading import Lock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from palms import PalmCounter, MODEL, DIGEST

import cv2
import numpy as np

HOST = os.environ.get("IDENTITY_WORKER_HOST", "127.0.0.1")
PORT = int(os.environ.get("IDENTITY_WORKER_PORT", "4318"))
YUNET_MODEL = os.environ.get("YUNET_MODEL", "./data/models/face_detection_yunet_2023mar.onnx")
SFACE_MODEL = os.environ.get("SFACE_MODEL", "./data/models/face_recognition_sface_2021dec.onnx")

detector = cv2.FaceDetectorYN.create(YUNET_MODEL, "", (320, 320), 0.9, 0.3, 5000)
recognizer = cv2.FaceRecognizerSF.create(SFACE_MODEL, "")
model_lock = Lock()
palm_lock = Lock()
try:
    palms = PalmCounter(os.environ.get("PALM_MODEL", os.path.join(os.path.dirname(YUNET_MODEL), MODEL)))
except (OSError, ValueError, cv2.error):
    # Missing optional weights must not affect the face comparison endpoint.
    palms = None


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


MODEL_INFO = {
    "detector": {"name": "OpenCV YuNet", "version": "2023mar", "sha256": sha256(YUNET_MODEL), "license": "MIT"},
    "recognizer": {"name": "OpenCV SFace", "version": "2021dec", "sha256": sha256(SFACE_MODEL), "license": "Apache-2.0"},
    "opencv": cv2.__version__,
}


def decode_image(value: str):
    raw = base64.b64decode(value, validate=True)
    image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Unable to decode image")
    return image


def detect(image):
    # YuNet can miss a face filling a high-resolution frame. Retry only a
    # zero-detection result and align the original pixels, never a thumbnail.
    height, width = image.shape[:2]
    for size in (max(width, height), 640, 480, 320):
        if size > max(width, height):
            continue
        scale = size / max(width, height)
        view = image if scale == 1 else cv2.resize(
            image, (max(1, round(width * scale)), max(1, round(height * scale))),
            interpolation=cv2.INTER_AREA)
        detector.setInputSize((view.shape[1], view.shape[0]))
        _, faces = detector.detect(view)
        if faces is not None and len(faces):
            faces[:, :14:2] *= width / view.shape[1]
            faces[:, 1:14:2] *= height / view.shape[0]
            return list(faces)
    return []


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            self.send_json(404, {"error": "Not found"})
            return
        self.send_json(200, {"ok": True, "palmDetector": palms is not None, "model": "opencv-yunet-sface", "models": MODEL_INFO})

    def do_POST(self):
        if self.path not in ("/compare", "/palms"):
            self.send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("content-length", "0"))
            if length <= 0 or length > 50_000_000:
                raise ValueError("Invalid request size")
            payload = json.loads(self.rfile.read(length))
            if self.path == "/palms":
                if palms is None:
                    self.send_json(503, {"error": "Palm detector unavailable"})
                    return
                image = decode_image(payload["candidateBase64"])
                with palm_lock:
                    hits = palms.detect(image)
                self.send_json(200, {"palms": hits, "sha256": DIGEST})
                return
            reference = decode_image(payload["referenceBase64"])
            candidate = decode_image(payload["candidateBase64"])
            with model_lock:
                reference_faces = detect(reference)
                candidate_faces = detect(candidate)
            if len(reference_faces) != 1:
                raise ValueError(f"Reference must contain exactly one face; found {len(reference_faces)}")
            if len(candidate_faces) != 1:
                self.send_json(200, {"faceCount": len(candidate_faces), "similarity": -1, "model": "opencv-yunet-sface"})
                return
            with model_lock:
                reference_aligned = recognizer.alignCrop(reference, reference_faces[0])
                candidate_aligned = recognizer.alignCrop(candidate, candidate_faces[0])
                reference_feature = recognizer.feature(reference_aligned).copy()
                candidate_feature = recognizer.feature(candidate_aligned)
                similarity = float(recognizer.match(reference_feature, candidate_feature, cv2.FaceRecognizerSF_FR_COSINE))
            self.send_json(200, {"faceCount": 1, "similarity": similarity, "model": "opencv-yunet-sface", "models": MODEL_INFO})
        except Exception as error:
            self.send_json(400, {"error": str(error)})

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()

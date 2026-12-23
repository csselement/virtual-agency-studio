# VAS Identity Worker

Loopback-only face comparison using OpenCV YuNet and SFace. It accepts image bytes as base64 JSON and never accepts filesystem paths.

The worker requires the exact ONNX files configured by `YUNET_MODEL` and `SFACE_MODEL`. The installer downloads pinned OpenCV Zoo revisions, verifies SHA-256, and stores the corresponding license text. Do not substitute InsightFace pretrained weights without a commercial license.

```bash
bash apps/identity-worker/install_models.sh
python3 -m venv .venv-identity
.venv-identity/bin/pip install -r apps/identity-worker/requirements.txt
IDENTITY_WORKER_HOST=127.0.0.1 IDENTITY_WORKER_PORT=4318 .venv-identity/bin/python apps/identity-worker/identity_worker.py
```

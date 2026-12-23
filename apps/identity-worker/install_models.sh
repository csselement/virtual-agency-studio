#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MODEL_DIR="${MODEL_DIR:-${ROOT_DIR}/data/models}"
YUNET_COMMIT="f12e12798e8314f7c074a6656816c048dcc95b7a"
SFACE_COMMIT="ba91a3b91d00d76e86540d4013f944bd6b514e39"
YUNET_SHA256="8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
SFACE_SHA256="0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"

PALM_COMMIT="48b10fa505aeb51fbd127fc60a5c660040e823b7"
PALM_SHA256="78ff51c38496b7fc8b8ebdb6cc8c1abb02fa6c38427c6848254cdaba57fcce7c"
mkdir -p "${MODEL_DIR}/licenses"

download_verified() {
  local url="$1"
  local destination="$2"
  local expected="$3"
  local temporary="${destination}.download"
  curl -fsSL "${url}" -o "${temporary}"
  printf '%s  %s\n' "${expected}" "${temporary}" | sha256sum -c -
  mv "${temporary}" "${destination}"
}

download_verified \
  "https://github.com/opencv/opencv_zoo/raw/${YUNET_COMMIT}/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" \
  "${MODEL_DIR}/face_detection_yunet_2023mar.onnx" \
  "${YUNET_SHA256}"

download_verified \
  "https://github.com/opencv/opencv_zoo/raw/${SFACE_COMMIT}/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" \
  "${MODEL_DIR}/face_recognition_sface_2021dec.onnx" \
  "${SFACE_SHA256}"

download_verified "https://media.githubusercontent.com/media/opencv/opencv_zoo/${PALM_COMMIT}/models/palm_detection_mediapipe/palm_detection_mediapipe_2023feb.onnx" "${MODEL_DIR}/palm_detection_mediapipe_2023feb.onnx" "${PALM_SHA256}"
curl -fsSL "https://raw.githubusercontent.com/opencv/opencv_zoo/${PALM_COMMIT}/models/palm_detection_mediapipe/LICENSE" -o "${MODEL_DIR}/licenses/PALM-LICENSE.txt"
curl -fsSL "https://raw.githubusercontent.com/opencv/opencv_zoo/${YUNET_COMMIT}/models/face_detection_yunet/LICENSE" -o "${MODEL_DIR}/licenses/YUNET-MIT.txt"
curl -fsSL "https://raw.githubusercontent.com/opencv/opencv_zoo/${SFACE_COMMIT}/models/face_recognition_sface/LICENSE" -o "${MODEL_DIR}/licenses/SFACE-LICENSE.txt"

printf '%s\n' \
  "Palm 2023feb commit=${PALM_COMMIT} sha256=${PALM_SHA256} license=Apache-2.0" \
  "YuNet 2023mar commit=${YUNET_COMMIT} sha256=${YUNET_SHA256} license=MIT" \
  "SFace 2021dec commit=${SFACE_COMMIT} sha256=${SFACE_SHA256} license=Apache-2.0" \
  > "${MODEL_DIR}/MODEL-MANIFEST.txt"

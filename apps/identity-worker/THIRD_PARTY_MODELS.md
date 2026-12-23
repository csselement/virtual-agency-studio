# Third-party vision models

VAS uses only the pinned OpenCV Zoo models below. The installer verifies their SHA-256 hashes and stores the corresponding license text beside the models under `data/models/licenses`.

| Model | Version | Upstream commit | SHA-256 | License |
| --- | --- | --- | --- | --- |
| YuNet face detector | 2023mar | `f12e12798e8314f7c074a6656816c048dcc95b7a` | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` | MIT |
| SFace recognizer | 2021dec | `ba91a3b91d00d76e86540d4013f944bd6b514e39` | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` | Apache-2.0 |
| [MediaPipe palm detector](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/palm_detection_mediapipe) | 2023feb | `48b10fa505aeb51fbd127fc60a5c660040e823b7` | `78ff51c38496b7fc8b8ebdb6cc8c1abb02fa6c38427c6848254cdaba57fcce7c` | Apache-2.0 |

The palm detector runs locally on a full frame and overlapping tiles for the single-subject photo workflow. It is optional for face comparison. Restart the identity worker after installing the weights. Its results can flag a shot or request manual review and cannot approve an identity.

No InsightFace pretrained weights are downloaded or distributed by this project.

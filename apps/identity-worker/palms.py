"""Optional local hand count for shot review. Never feeds identity scoring."""
import hashlib
from pathlib import Path

import cv2
import numpy as np

MODEL = "palm_detection_mediapipe_2023feb.onnx"
DIGEST = "78ff51c38496b7fc8b8ebdb6cc8c1abb02fa6c38427c6848254cdaba57fcce7c"
# The 192px network emits two candidates per fine cell and six per coarse cell.
CENTERS = np.array([((x+.5)*192/n, (y+.5)*192/n)
                    for n, copies in ((24, 2), (12, 6))
                    for y in range(n) for x in range(n)
                    for _ in range(copies)], dtype=np.float32)


class PalmCounter:
    def __init__(self, path):
        weights = Path(path).read_bytes()
        if hashlib.sha256(weights).hexdigest() != DIGEST:
            raise ValueError("Unverified palm model")
        self.net = cv2.dnn.readNetFromONNX(np.frombuffer(weights, np.uint8))

    def candidates(self, image, x, y):
        h, w = image.shape[:2]
        scale = 192 / max(h, w)
        offset = np.array([(192-round(w*scale))//2, (192-round(h*scale))//2])
        transform = np.array([[scale, 0, offset[0]], [0, scale, offset[1]]])
        thumb = cv2.warpAffine(image, transform, (192, 192))
        rgb = cv2.cvtColor(thumb, cv2.COLOR_BGR2RGB)
        self.net.setInput(rgb[None].astype(np.float32)/255)
        pred = self.net.forward(self.net.getUnconnectedOutLayersNames())
        boxes = next(v[0] for v in pred if v.shape[-1] == 18)
        logits = next(v[0,:,0] for v in pred if v.shape[-1] == 1)
        for i in np.flatnonzero(logits > 0.2):
            center = (CENTERS[i]+boxes[i,:2]-offset)/scale
            size = boxes[i,2:4]/scale
            if np.any(size < 8) or np.any(center < 0) or np.any(center >= (w,h)):
                continue
            score = float(1/(1+np.exp(-logits[i])))
            yield score, center+[x,y], float(max(size))

    def detect(self, image):
        h, w = image.shape[:2]
        # Overlapping tiles retain small grips. Merge detections in original
        # coordinates so a hand on a tile boundary isn't counted twice.
        views = [(0,0,w,h)]
        side = round(.67*min(h,w))
        for y in (0,(h-side)//2,h-side):
            for x in (0,w-side):
                views.append((x,y,side,side))
        for fraction in (.52, .88):
            wide = round(fraction*min(h,w))
            for y in (0,(h-wide)//2,h-wide):
                for x in (0,(w-wide)//2,w-wide):
                    views.append((x,y,wide,wide))
        views = list(dict.fromkeys(views))
        seen = []
        for view,(x,y,sw,sh) in enumerate(views):
            for score, center, width in sorted(self.candidates(image[y:y+sh,x:x+sw],x,y),key=lambda p:-p[0]):
                for cluster in seen:
                    if np.linalg.norm(cluster[0]-center) < max(width,cluster[1])*.62:
                        cluster[2].add(view)
                        if score > cluster[3]:
                            cluster[0],cluster[1],cluster[3] = center,width,score
                        break
                else:
                    seen.append([center,width,{view},score])
        hands = []
        for center, size, support, score in seen:
            if score < .7 and len(support) < 2:
                continue
            near = np.clip((center-size*.77)*[1000/w,1000/h],0,1000)
            far = np.clip((center+size*.77)*[1000/w,1000/h],0,1000)
            hands.append({"box":np.rint(np.r_[near,far]).astype(int).tolist(),
                          "score":round(score,3),"views":len(support)})
        return sorted(hands,key=lambda hit:-hit["score"])[:6]

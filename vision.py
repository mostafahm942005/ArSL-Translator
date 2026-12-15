"""Same image and hand representation for offline training and live prediction."""
from pathlib import Path
import io
import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
MODELS = ROOT / "models"
ARTIFACTS = ROOT / "artifacts"
HAND_MODEL = MODELS / "hand_landmarker.task"
HAND_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"

def read_image(data):
    with Image.open(io.BytesIO(data)) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((960, 960))
        small = np.asarray(im.convert("L").resize((9, 8), Image.Resampling.LANCZOS))
        signature = np.packbits(small[:, 1:] > small[:, :-1]).tobytes().hex()
        return np.asarray(im).copy(), signature

class HandTracker:
    def __init__(self):
        import mediapipe as mp
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
        self.mp = mp
        if not HAND_MODEL.exists():
            raise FileNotFoundError("Run 01_SETUP.cmd to install the hand tracker.")
        self.detector = vision.HandLandmarker.create_from_options(
            vision.HandLandmarkerOptions(base_options=python.BaseOptions(model_asset_path=str(HAND_MODEL)),
                                        num_hands=1, min_hand_detection_confidence=0.45,
                                        min_hand_presence_confidence=0.45))
    def get(self, rgb):
        result = self.detector.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb))
        if not result.hand_world_landmarks:
            return None
        points = np.array([[p.x,p.y,p.z] for p in result.hand_world_landmarks[0]], dtype=np.float32)
        if result.handedness[0][0].category_name == "Left":
            points[:,0] *= -1
        points -= points[0].copy()
        scale = np.linalg.norm(points[[5,9,13,17]],axis=1).mean()
        if scale < 1e-6 or not np.isfinite(points).all():
            return None
        return (points / scale).astype(np.float32)
    def close(self):
        self.detector.close()

def features(points):
    # Position retains palm orientation. Unit bone directions emphasize finger curl.
    parent = [0,1,2,3,0,5,6,7,0,9,10,11,0,13,14,15,0,17,18,19]
    bones = points[1:] - points[parent]
    bones /= np.maximum(np.linalg.norm(bones,axis=1,keepdims=True),1e-6)
    return np.concatenate([points.ravel(), 0.6*bones.ravel()]).astype(np.float32)

class Classifier:
    def __init__(self, x, y, radii):
        self.x = np.ascontiguousarray(x, dtype=np.float32)
        self.y = y
        self.radii = radii
        self.norms = np.einsum("ij,ij->i",self.x,self.x)
    def predict(self, f):
        # Use einsum instead of starting a BLAS worker pool on every webcam frame.
        d2 = np.maximum(self.norms + np.dot(f,f) - 2*np.einsum("ij,j->i",self.x,f),0)
        k = min(7, len(d2))
        near = np.argpartition(d2, k-1)[:k]
        dist = np.sqrt(d2[near])
        weights = 1 / np.maximum(dist,0.04)**3
        scores = np.bincount(self.y[near], weights=weights, minlength=len(self.radii))
        winner = int(scores.argmax())
        closest = dist[self.y[near] == winner].min()
        confidence = scores[winner] / scores.sum()
        confidence *= min(1.0, float(self.radii[winner]) / max(0.01, float(closest)))
        return winner, float(confidence)

import os
import cv2
import numpy as np
from typing import List, Dict, Any
from insightface.app import FaceAnalysis

from .base import FaceEngine, compute_quality_score

class InsightFaceEngine(FaceEngine):
    def __init__(self):
        # We explicitly require the license ACK flag
        if os.environ.get("FACE_MODEL_LICENSE_ACK", "false").lower() != "true":
            raise RuntimeError("InsightFace models require a commercial license. Set FACE_MODEL_LICENSE_ACK=true if you have one.")
            
        self._app = FaceAnalysis(name='buffalo_l', providers=['CPUExecutionProvider'])
        # det_size can be configurable but we default to 640x640 for consistency
        # In a real app we might do multi-scale if requested
        self._app.prepare(ctx_id=0, det_size=(640, 640))
        
    @property
    def name(self) -> str:
        return "insightface"

    @property
    def version(self) -> str:
        return "0.7.3"

    @property
    def dim(self) -> int:
        return 512

    def detect_and_embed(self, img: np.ndarray) -> List[Dict[str, Any]]:
        faces = self._app.get(img)
        results = []
        
        for face in faces:
            bbox = face.bbox.tolist()
            det_score = float(face.det_score)
            embedding = face.normed_embedding.tolist()
            keypoints = face.kps.tolist() if face.kps is not None else []
            pose = face.pose.tolist() if face.pose is not None else [0.0, 0.0, 0.0]
            
            # Compute image level metrics for quality
            x1, y1, x2, y2 = [int(v) for v in bbox]
            h, w = img.shape[:2]
            cx1 = max(0, x1)
            cy1 = max(0, y1)
            cx2 = min(w, x2)
            cy2 = min(h, y2)
            
            crop = img[cy1:cy2, cx1:cx2]
            
            if crop.size > 0:
                gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
                blur_score = cv2.Laplacian(gray, cv2.CV_64F).var()
                exposure_score = np.mean(gray)
            else:
                blur_score = 0.0
                exposure_score = 128.0
                
            q_score, q_dict = compute_quality_score(bbox, keypoints, pose, blur_score, exposure_score, det_score)
            
            results.append({
                "bbox": bbox,
                "det_score": det_score,
                "embedding": embedding,
                "keypoints": keypoints,
                "pose": pose,
                "quality_score": q_score,
                "quality": q_dict
            })
            
        return results

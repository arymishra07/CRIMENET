import os
import cv2
import numpy as np
import urllib.request
from typing import List, Dict, Any

from .base import FaceEngine, compute_quality_score
import logging

logger = logging.getLogger(__name__)

class SFaceEngine(FaceEngine):
    def __init__(self):
        # Determine model paths
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        models_dir = os.path.join(base_dir, "models")
        os.makedirs(models_dir, exist_ok=True)
        
        self.yunet_path = os.path.join(models_dir, "face_detection_yunet_2023mar.onnx")
        self.sface_path = os.path.join(models_dir, "face_recognition_sface_2021dec.onnx")
        
        self._ensure_models()
        
        # Initialize YuNet (detection)
        self.detector = cv2.FaceDetectorYN.create(
            model=self.yunet_path,
            config="",
            input_size=(320, 320),
            score_threshold=0.5,
            nms_threshold=0.3,
            top_k=5000
        )
        
        # Initialize SFace (recognition)
        self.recognizer = cv2.FaceRecognizerSF.create(
            model=self.sface_path,
            config=""
        )

    def _ensure_models(self):
        # We download them if missing to allow local tests to pass, 
        # but in production, these are baked into the Docker image.
        if not os.path.exists(self.yunet_path):
            logger.warning("YuNet model missing. Downloading... (In prod, this should be baked in)")
            urllib.request.urlretrieve(
                "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
                self.yunet_path
            )
        if not os.path.exists(self.sface_path):
            logger.warning("SFace model missing. Downloading... (In prod, this should be baked in)")
            urllib.request.urlretrieve(
                "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
                self.sface_path
            )

    @property
    def name(self) -> str:
        return "opencv_sface"

    @property
    def version(self) -> str:
        return "2021dec"

    @property
    def dim(self) -> int:
        return 128

    def detect_and_embed(self, img: np.ndarray) -> List[Dict[str, Any]]:
        h, w = img.shape[:2]
        self.detector.setInputSize((w, h))
        
        # YuNet returns: [faces, 15] where faces is N faces
        # each face: x1, y1, w, h, x_re, y_re, x_le, y_le, x_nt, y_nt, x_rcm, y_rcm, x_lcm, y_lcm, score
        _, faces = self.detector.detect(img)
        
        results = []
        if faces is not None:
            for face in faces:
                x1, y1, w_box, h_box = face[:4]
                bbox = [float(x1), float(y1), float(x1 + w_box), float(y1 + h_box)]
                
                # keypoints: right eye, left eye, nose tip, right mouth corner, left mouth corner
                keypoints = [
                    [float(face[4]), float(face[5])],
                    [float(face[6]), float(face[7])],
                    [float(face[8]), float(face[9])],
                    [float(face[10]), float(face[11])],
                    [float(face[12]), float(face[13])]
                ]
                
                det_score = float(face[14])
                
                # SFace needs alignment first
                aligned_face = self.recognizer.alignCrop(img, face)
                
                # Extract feature
                feature = self.recognizer.feature(aligned_face)
                # Normalize embedding
                embedding = feature[0].tolist()
                
                # YuNet does not provide pose out of the box, we approximate it as [0,0,0]
                pose = [0.0, 0.0, 0.0]
                
                # Quality metrics
                cx1 = max(0, int(bbox[0]))
                cy1 = max(0, int(bbox[1]))
                cx2 = min(w, int(bbox[2]))
                cy2 = min(h, int(bbox[3]))
                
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

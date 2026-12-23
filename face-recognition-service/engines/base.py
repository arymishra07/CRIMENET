from abc import ABC, abstractmethod
from typing import List, Dict, Any, Tuple
import numpy as np

class FaceEngine(ABC):
    @property
    @abstractmethod
    def name(self) -> str:
        """Name of the engine (e.g., 'insightface', 'opencv_sface')"""
        pass

    @property
    @abstractmethod
    def version(self) -> str:
        """Model version (e.g., '0.7.3', '2021dec')"""
        pass

    @property
    @abstractmethod
    def dim(self) -> int:
        """Dimensionality of the embedding (e.g., 512, 128)"""
        pass

    @abstractmethod
    def detect_and_embed(self, img: np.ndarray) -> List[Dict[str, Any]]:
        """
        Takes a BGR image and returns a list of faces.
        Each face dictionary should contain:
        - bbox: list of 4 floats [x1, y1, x2, y2]
        - det_score: float
        - embedding: list of floats
        - keypoints: list of 5 (x,y) points
        - pose: list of 3 floats [pitch, yaw, roll] (or approximated if not available)
        - quality: float (0.0 to 1.0)
        """
        pass

def compute_quality_score(bbox: List[float], keypoints: List[List[float]], pose: List[float], blur_score: float, exposure_score: float, det_score: float) -> Tuple[float, Dict[str, Any]]:
    """
    Computes a comprehensive quality score.
    Returns (qualityScore, qualityDict)
    """
    # 1. Inter-ocular distance (IOD)
    if keypoints and len(keypoints) == 5:
        left_eye = np.array(keypoints[0])
        right_eye = np.array(keypoints[1])
        iod = np.linalg.norm(left_eye - right_eye)
    else:
        # Fallback to bbox width approximation
        iod = (bbox[2] - bbox[0]) * 0.4

    # Cap IOD score
    iod_score = min(1.0, iod / 60.0) # 60+ pixels is ideal

    # 2. Pose penalty (yaw, pitch, roll)
    # Ideally pose values are close to 0
    pitch, yaw, roll = pose
    # Normalize pose penalty (assuming max typical angle is around 90 degrees)
    pose_penalty = min(1.0, (abs(pitch) + abs(yaw) + abs(roll)) / 180.0)
    pose_score = 1.0 - pose_penalty

    # 3. Blur score (variance of Laplacian) - assume >100 is clear, <10 is very blurry
    blur_norm = min(1.0, blur_score / 100.0)

    # 4. Exposure score - assume 0-255 mean brightness, ideal is 128
    exposure_dist = abs(exposure_score - 128) / 128.0
    exposure_norm = 1.0 - exposure_dist

    # Final score weighted combination
    quality_score = (
        iod_score * 0.35 +
        pose_score * 0.25 +
        blur_norm * 0.15 +
        exposure_norm * 0.10 +
        det_score * 0.15
    )
    
    quality_dict = {
        "iod": float(iod),
        "pose": {"pitch": float(pitch), "yaw": float(yaw), "roll": float(roll)},
        "blur": float(blur_score),
        "exposure": float(exposure_score)
    }

    return float(quality_score), quality_dict

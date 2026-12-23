import os
import logging
from .base import FaceEngine

logger = logging.getLogger(__name__)

def get_engine() -> FaceEngine:
    engine_name = os.environ.get("FACE_MATCH_ENGINE", "opencv_sface").lower()
    
    if engine_name == "insightface":
        from .insightface_engine import InsightFaceEngine
        return InsightFaceEngine()
    elif engine_name == "opencv_sface":
        from .sface_engine import SFaceEngine
        return SFaceEngine()
    elif engine_name == "vendor":
        from .vendor_engine import VendorEngine
        return VendorEngine()
    else:
        logger.warning(f"Unknown engine '{engine_name}', falling back to opencv_sface")
        from .sface_engine import SFaceEngine
        return SFaceEngine()

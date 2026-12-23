from typing import List, Dict, Any
import numpy as np

from .base import FaceEngine

class VendorEngine(FaceEngine):
    def __init__(self):
        # Placeholder for proprietary SDK init
        pass
        
    @property
    def name(self) -> str:
        return "proprietary_vendor"

    @property
    def version(self) -> str:
        return "1.0.0"

    @property
    def dim(self) -> int:
        return 128

    def detect_and_embed(self, img: np.ndarray) -> List[Dict[str, Any]]:
        # This is just a stub slot
        raise NotImplementedError("Vendor engine not implemented")

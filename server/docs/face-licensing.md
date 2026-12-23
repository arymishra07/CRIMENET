# Face Recognition Licensing and Configuration

By default, CrimeNet's face recognition pipeline uses the **OpenCV Zoo SFace** model (`opencv_sface`). This model is based on YuNet for detection and SFace for recognition. It is available under the Apache 2.0 license, making it suitable for commercial and production use without restrictions.

## InsightFace

We provide integration with **InsightFace** (using the `buffalo_l` model pack) which provides superior accuracy, especially in unconstrained environments (CCTV). However, the pretrained models distributed by InsightFace are licensed for **non-commercial research purposes only**. 

To use InsightFace in a production or commercial deployment, you must:
1. Contact InsightFace (recognition-oss-pack@insightface.ai) to obtain a commercial license for the models.
2. Explicitly acknowledge that you have obtained this license (or are using it strictly for research) by setting the following environment variable in the server:

```env
FACE_MODEL_LICENSE_ACK=true
FACE_MATCH_ENGINE=insightface
```

If `FACE_MODEL_LICENSE_ACK` is not explicitly set to `true`, the face recognition service will refuse to start with InsightFace and will log an error.

## Vendor Integration

The system includes a `vendor_engine.py` stub. If you purchase an SDK from an established biometrics vendor, you can implement the `FaceEngine` abstract interface in this stub and configure CrimeNet to use it by setting `FACE_MATCH_ENGINE=vendor`.

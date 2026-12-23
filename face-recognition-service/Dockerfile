FROM python:3.11.18-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf AS builder
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential \
 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -c constraints.txt

FROM python:3.11.18-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf AS runtime
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin
COPY . .
# Default engine models (OpenCV YuNet and SFace) are baked in, so starting needs no network.
RUN mkdir -p models && python -c "\
import urllib.request as u; base='https://github.com/opencv/opencv_zoo/raw/main/models/'; \
u.urlretrieve(base+'face_detection_yunet/face_detection_yunet_2023mar.onnx','models/face_detection_yunet_2023mar.onnx'); \
u.urlretrieve(base+'face_recognition_sface/face_recognition_sface_2021dec.onnx','models/face_recognition_sface_2021dec.onnx')" \
 && chown -R 1001:1001 models
USER 1001:1001
ENV PYTHONUNBUFFERED=1 HOME=/tmp
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=12 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"]
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

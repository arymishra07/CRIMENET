FROM python:3.11.18-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf AS builder
WORKDIR /app
COPY requirements.txt constraints.txt ./
# CPU build of torch first (the watermark library imports it): the default Linux wheel carries CUDA. Same version as in
# constraints.txt.
RUN pip install --no-cache-dir torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r requirements.txt -c constraints.txt

# FFmpeg for video and audio evidence, built from the release source under LGPL-2.1-or-later (no --enable-gpl, no
# --enable-nonfree). Left out on purpose: every network protocol and every playlist, so a hostile file cannot name another
# file or address. The kinds are those of media_kinds.py. The encoders are only for the copy an officer plays and for sound
# read as text; libvpx, Opus and dav1d are under BSD licences. One static program each, used by media_sandbox.py.
FROM python:3.11.18-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf AS ffmpeg
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev make meson nasm ninja-build pkgconf xz-utils \
    libopus-dev libvpx-dev \
 && rm -rf /var/lib/apt/lists/*
# Debian has no static library of dav1d. The checksum is the one VideoLAN publishes beside the file.
ADD --checksum=sha256:ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e \
    https://downloads.videolan.org/pub/videolan/dav1d/1.5.5/dav1d-1.5.5.tar.xz /dav1d/dav1d.tar.xz
RUN cd /dav1d && tar xf dav1d.tar.xz --strip-components=1 \
 && meson setup build --prefix=/usr/local --libdir=lib --buildtype=release --default-library=static -Denable_tools=false -Denable_tests=false \
 && ninja -C build install
# The checksum is of the file whose signature by the FFmpeg release key (FCF986EA...D67658D8) was checked.
ADD --checksum=sha256:8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac \
    https://ffmpeg.org/releases/ffmpeg-8.1.4.tar.xz /src/ffmpeg.tar.xz
RUN cd /src && tar xf ffmpeg.tar.xz --strip-components=1 \
 && ./configure --disable-everything --disable-autodetect --disable-network --disable-doc --disable-ffplay --disable-debug \
    --disable-avdevice --extra-ldflags=-static --pkg-config-flags=--static --enable-libvpx --enable-libopus --enable-libdav1d \
    --enable-protocol=file \
    --enable-demuxer=mov,wav,avi,matroska,asf,flv,mpegts,mpegps,dhav,mp3,aac,amr,ogg,flac,aiff,caf \
    --enable-demuxer=h264,hevc,mpegvideo \
    --enable-parser=h264,hevc,mpeg4video,mpegvideo,h263,mjpeg,vc1,vp8,vp9,av1 \
    --enable-parser=aac,aac_latm,ac3,amr,dca,flac,gsm,mpegaudio,opus,vorbis \
    --enable-bsf=aac_adtstoasc,extract_extradata,h264_mp4toannexb,hevc_mp4toannexb,mpeg4_unpack_bframes,vp9_superframe_split,av1_frame_merge \
    --enable-decoder=h264,hevc,mpeg4,mpeg1video,mpeg2video,h263,h263p,mjpeg,vp8,vp9,libdav1d,theora,flv,svq1,svq3 \
    --enable-decoder=msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1 \
    --enable-decoder=aac,aac_latm,mp1float,mp2float,mp3float,ac3,eac3,dca,alac,flac,opus,vorbis,speex,amrnb,amrwb \
    --enable-decoder=wmav1,wmav2,wmapro,wmavoice,nellymoser,qcelp,evrc,gsm,gsm_ms,g723_1,g729 \
    --enable-decoder=pcm_u8,pcm_s8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be \
    --enable-decoder=pcm_alaw,pcm_mulaw,pcm_bluray,pcm_dvd,adpcm_ms,adpcm_ima_wav,adpcm_ima_qt,adpcm_g722,adpcm_g726,adpcm_g726le,adpcm_swf \
    --enable-encoder=ppm,rawvideo,pcm_s16le,aac,libvpx_vp8,libopus --enable-muxer=rawvideo,framecrc,wav,mp4,webm \
    --enable-filter=select,split,scale,format,tile,null,copy,transpose,hflip,vflip,fps,setsar \
    --enable-filter=aresample,aformat,anull,atrim,showwavespic \
 && make -j"$(nproc)" ffmpeg ffprobe && strip ffmpeg ffprobe && mkdir /out && mv ffmpeg ffprobe COPYING.LGPLv2.1 /out/ \
 && cp /dav1d/COPYING /out/COPYING.dav1d && cp /usr/share/doc/libvpx-dev/copyright /out/COPYING.libvpx \
 && cp /usr/share/doc/libopus-dev/copyright /out/COPYING.opus \
 && /out/ffmpeg -hide_banner -L | grep -q "GNU Lesser General Public"

FROM python:3.11.18-slim-trixie@sha256:d53230baf257e695b3d3096b8bfe47bb24ebde171eb74b9d3c5164cf017849cf AS runtime
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libcairo2 libpango-1.0-0 libgdk-pixbuf-2.0-0 libffi8 \
    libfribidi0 fonts-dejavu-core fonts-noto-core \
    qpdf tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin tesseract-ocr-guj tesseract-ocr-mar \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin
COPY --from=ffmpeg /out /opt/ffmpeg
COPY . .
USER 1001:1001
# One core for each page: Tesseract's own threads slow it down when several pages are read at once.
ENV PYTHONUNBUFFERED=1 HOME=/tmp OMP_THREAD_LIMIT=1
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=12 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"]
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

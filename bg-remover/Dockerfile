# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Model stage
#
# Models are downloaded and checksum-verified at build time. Nothing is fetched
# at runtime, and the runtime image never needs network access.
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS models

RUN apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 update \
    && apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /models

RUN curl -fL --retry 10 --retry-delay 5 --retry-all-errors \
      -o /models/u2netp.onnx \
      https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx \
    && echo "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8  /models/u2netp.onnx" \
       | sha256sum -c -

RUN curl -fL --retry 10 --retry-delay 5 --retry-all-errors \
      -o /models/isnet-general-use.onnx \
      https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx \
    && echo "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a  /models/isnet-general-use.onnx" \
       | sha256sum -c -

RUN curl -fL --retry 10 --retry-delay 5 --retry-all-errors \
      -o /models/birefnet-general-lite.onnx \
      https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx \
    && echo "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333  /models/birefnet-general-lite.onnx" \
       | sha256sum -c -

RUN curl -fL --retry 10 --retry-delay 5 --retry-all-errors \
      -o /models/birefnet-general.onnx \
      https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-epoch_244.onnx \
    && echo "58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c  /models/birefnet-general.onnx" \
       | sha256sum -c -

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_RETRIES=10 \
    PIP_TIMEOUT=60 \
    U2NET_HOME=/models \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp \
    OMP_NUM_THREADS=2

RUN apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 update \
    && apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    bash -c 'for attempt in 1 2 3 4 5; do \
      pip install --retries 10 --timeout 60 -r requirements.txt && exit 0; \
      echo "pip install failed, retrying"; sleep 5; \
    done; exit 1'

COPY --from=models /models /models
COPY app.py ./
COPY tests ./tests

RUN python -m unittest discover -s tests -v \
    && groupadd --gid 10002 bgremover \
    && useradd --uid 10002 --gid 10002 --no-create-home --shell /usr/sbin/nologin bgremover

USER bgremover

EXPOSE 7000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7000/health', timeout=3)"

LABEL org.opencontainers.image.source="https://github.com/calz-openslops/openpic" \
      org.opencontainers.image.description="CPU-only background removal sidecar for openpic (FastAPI + rembg + ONNX Runtime)" \
      org.opencontainers.image.licenses="MIT"

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7000", "--workers", "1", "--no-access-log"]

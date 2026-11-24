"""openpic background-removal sidecar.

Internal service. It receives an image and returns an RGBA PNG cutout. Only one
model is kept in memory at a time; switching models unloads the previous one.
"""

from __future__ import annotations

import asyncio
import gc
import logging
import os
from contextlib import asynccontextmanager
from typing import Iterator

import anyio
import onnxruntime as ort
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response
from rembg import new_session, remove

LOGGER = logging.getLogger("openpic.bg_remover")

DEFAULT_MODEL = os.getenv("BG_DEFAULT_MODEL", "isnet-general-use")
MAX_INPUT_BYTES = int(os.getenv("BG_MAX_INPUT_BYTES", str(50 * 1024 * 1024)))
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

MODEL_INFO: dict[str, dict[str, object]] = {
    "u2netp": {
        "id": "u2netp",
        "label": "Fast",
        "description": "Smallest model. Best for quick previews and weak CPUs.",
        "quality": "fast",
    },
    "isnet-general-use": {
        "id": "isnet-general-use",
        "label": "Balanced",
        "description": "Default model. Good edges and detail at a moderate speed.",
        "quality": "balanced",
    },
    "birefnet-general": {
        "id": "birefnet-general",
        "label": "High quality (slower)",
        "description": "Best-quality model. Uses substantially more CPU and memory.",
        "quality": "high",
    },
}
MODEL_IDS = tuple(MODEL_INFO)


def looks_like_image(data: bytes) -> bool:
    signatures = (
        PNG_SIGNATURE,
        b"\xff\xd8\xff",
        b"RIFF",
        b"GIF87a",
        b"GIF89a",
        b"II*\x00",
        b"MM\x00*",
        b"BM",
    )
    return any(data.startswith(signature) for signature in signatures)


class ModelManager:
    """Serializes model loading and inference across the single process."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._session: object | None = None
        self._model: str | None = None

    @property
    def loaded_model(self) -> str | None:
        return self._model

    def _load(self, model: str) -> None:
        if self._session is not None and self._model == model:
            return

        if self._session is not None:
            LOGGER.info("unloading model %s", self._model)
            self._session = None
            self._model = None
            gc.collect()

        LOGGER.info("loading model %s", model)
        options = ort.SessionOptions()
        # Background removal is CPU-only and can be memory hungry. Disabling the
        # arena and memory pattern keeps the peak lower on 8-16 GB hosts.
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.intra_op_num_threads = int(os.getenv("OMP_NUM_THREADS", "2"))
        options.inter_op_num_threads = 1
        self._session = new_session(
            model,
            sess_opts=options,
            providers=["CPUExecutionProvider"],
        )
        self._model = model
        LOGGER.info("loaded model %s", model)

    def _infer(self, data: bytes, only_mask: bool) -> bytes:
        if self._session is None:
            raise RuntimeError("model session is not loaded")
        result = remove(
            data,
            session=self._session,
            only_mask=only_mask,
            force_return_bytes=True,
        )
        return bytes(result)

    async def preload(self, model: str) -> None:
        async with self._lock:
            await anyio.to_thread.run_sync(self._load, model)

    async def run(self, data: bytes, model: str, only_mask: bool) -> bytes:
        async with self._lock:
            await anyio.to_thread.run_sync(self._load, model)
            return await anyio.to_thread.run_sync(self._infer, data, only_mask)

    async def close(self) -> None:
        async with self._lock:
            self._session = None
            self._model = None
            gc.collect()


manager = ModelManager()


@asynccontextmanager
async def lifespan(_: FastAPI) -> Iterator[None]:
    preload = os.getenv("BG_PRELOAD_MODEL", "").strip()
    if preload:
        if preload not in MODEL_INFO:
            raise RuntimeError(f"BG_PRELOAD_MODEL must be one of {', '.join(MODEL_IDS)}")
        await manager.preload(preload)
    yield
    await manager.close()


app = FastAPI(
    title="openpic bg-remover",
    version=os.getenv("APP_VERSION", "0.0.0"),
    lifespan=lifespan,
)


@app.get("/health")
async def health() -> dict[str, object]:
    return {
        "status": "ok",
        "service": "openpic-bg-remover",
        "defaultModel": DEFAULT_MODEL,
        "loadedModel": manager.loaded_model,
        "models": list(MODEL_IDS),
    }


@app.get("/models")
async def models() -> dict[str, object]:
    return {
        "defaultModel": DEFAULT_MODEL,
        "models": [MODEL_INFO[model] for model in MODEL_IDS],
    }


@app.post("/remove")
async def remove_background(
    file: UploadFile = File(...),
    model: str = Form(DEFAULT_MODEL),
    only_mask: bool = Form(False),
) -> Response:
    if model not in MODEL_INFO:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported model. Use one of: {', '.join(MODEL_IDS)}",
        )

    if file.size is not None and file.size > MAX_INPUT_BYTES:
        raise HTTPException(status_code=413, detail="Input image is too large")

    data = await file.read(MAX_INPUT_BYTES + 1)
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Input image is empty")
    if len(data) > MAX_INPUT_BYTES:
        raise HTTPException(status_code=413, detail="Input image is too large")
    if not looks_like_image(data):
        raise HTTPException(status_code=415, detail="Unsupported input image format")

    try:
        result = await manager.run(data, model, only_mask)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except MemoryError as error:
        raise HTTPException(
            status_code=507,
            detail="Background remover ran out of memory",
        ) from error
    except Exception as error:  # pragma: no cover - depends on the model runtime
        LOGGER.exception("background removal failed")
        raise HTTPException(status_code=503, detail="Background removal failed") from error

    if not result.startswith(PNG_SIGNATURE):
        LOGGER.error("rembg returned a non-PNG payload")
        raise HTTPException(status_code=500, detail="Background remover returned invalid data")

    return Response(
        content=result,
        media_type="image/png",
        headers={"X-Openpic-Bg-Model": model},
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(_: object, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": "BG_REQUEST_FAILED", "message": exc.detail}},
    )

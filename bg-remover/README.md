# bg-remover

Internal Python 3.12 sidecar for background removal. It uses FastAPI, rembg and
ONNX Runtime, runs on CPU only, and is reachable only on the internal Docker
network.

- `POST /remove` — multipart `file` plus optional `model` and `only_mask`;
  returns an RGBA PNG cutout.
- `GET /health` — status, default model and the currently loaded model.
- `GET /models` — model labels and descriptions.

Models are downloaded and checksum-verified at build time. See
[`MODELS.md`](./MODELS.md) for model sizes, licenses and memory notes.

The sidecar serializes model loading and inference, keeps one model in memory at
a time, and disables the ONNX Runtime memory arena to lower peak memory.

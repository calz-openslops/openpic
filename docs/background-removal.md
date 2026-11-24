# Phase 4 background-removal verification

Verified against the built `openpic-bg-remover:local` and the composed app.

## Models

All three models are baked into the sidecar image and checksum-verified at build
time. Real inference through `POST /remove` was checked with a PNG fixture:

| Model               | Result          | Observed time on the verification host |
| ------------------- | --------------- | -------------------------------------- |
| `u2netp`            | 200, PNG cutout | ~1 s                                   |
| `isnet-general-use` | 200, PNG cutout | ~1 s                                   |
| `birefnet-general`  | 200, PNG cutout | ~67 s                                  |

The verification host had 7.2 GB RAM plus swap. `birefnet-general` is the
high-quality CPU option and is intended for a 16 GB production host. Switching
from BiRefNet back to `u2netp` unloaded the previous model correctly.

## API pipeline

- `removeBackground=true` + `backgroundMode=transparent` returns an RGBA PNG.
- `backgroundMode=solid` returns an opaque image with the requested color.
- `backgroundMode=blur` returns an opaque image with the original scene blurred.
- `preset=store-product` removes the background, places the subject on white,
  fits inside 1200×1200 and returns WebP.
- A HEIC iPhone-sized input converted through `birefnet-general` successfully.
- A mixed PNG + HEIC batch with background removal completed 2/2 files.
- `scripts/smoke.sh` passes, including transparent, solid, blur and preset
  checks.

The sidecar is CPU-only. It keeps one model in memory at a time, serializes
inference, and disables the ONNX Runtime memory arena to reduce peak memory.

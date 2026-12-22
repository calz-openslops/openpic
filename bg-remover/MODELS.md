# Background-removal models

All models are baked into `openpic-bg-remover:local` at build time and verified
with SHA-256. They are used through [rembg](https://github.com/danielgatis/rembg)
and ONNX Runtime on CPU.

| Model                   | Label                 | ONNX size | Source                                             | License    |
| ----------------------- | --------------------- | --------: | -------------------------------------------------- | ---------- |
| `u2netp`                | Fast                  |    4.4 MB | [U-2-Net](https://github.com/xuebinqin/U-2-Net)    | Apache-2.0 |
| `isnet-general-use`     | Standard (IS-Net)     |    170 MB | [IS-Net / DIS](https://github.com/xuebinqin/DIS)   | Apache-2.0 |
| `birefnet-general-lite` | Balanced (default)    |    214 MB | [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) | MIT        |
| `birefnet-general`      | High quality (slower) |    928 MB | [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) | MIT        |

Model files:

```text
/models/u2netp.onnx
/models/isnet-general-use.onnx
/models/birefnet-general-lite.onnx
/models/birefnet-general.onnx
```

Build-time checksums:

```text
309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8  u2netp.onnx
60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a  isnet-general-use.onnx
5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333  birefnet-general-lite.onnx
58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c  birefnet-general.onnx
```

## Memory

- `u2netp`: small, suitable for quick previews.
- `isnet-general-use`: legacy balanced model, lighter on older CPUs.
- `birefnet-general-lite`: the default; sharp BiRefNet edges while fitting comfortably on 8 GB hosts.
- `birefnet-general`: high quality but memory hungry. It needs about 16 GB of
  system memory in production. It is CPU-only and noticeably slower.

The sidecar keeps exactly one model in memory. Switching models unloads the
previous one and frees memory before loading the next.

## Manual verification

```bash
# Build and start the sidecar
docker compose build bg-remover
docker compose up -d bg-remover

# Health and model list inside the compose network:
docker compose exec bg-remover python - <<'PY'
import urllib.request
print(urllib.request.urlopen('http://127.0.0.1:7000/health').read().decode())
PY
```

For real inference, use the app with `removeBackground=true` and each model, or
run the smoke test against a running instance.

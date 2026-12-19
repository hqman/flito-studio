#!/usr/bin/env python3
"""
FLiTo Studio — Minimalist Gallery Web Demo Server.

Wraps Apple's official `demos/flito/fastapi_flito_demo.py` inference engine
without modifying upstream files, serving a refined minimalist 3D studio UI
at `/` while preserving every FLiTo inference endpoint and keeping the original
developer UI accessible at `/classic`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import shutil
import sys
import threading
import time

# Must be set before importing torch so Apple Silicon MPS falls back cleanly
# for ops not natively implemented on MPS (e.g. aten::unique_dim in SDF mesh)
# and FlexiCubes runs with optimal single-threaded OpenMP performance.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")

# Ensure ml-flito repo root is the working directory so checkpoint downloads
# (`artifacts/checkpoints/`) and relative paths match upstream expectations.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
ML_FLITO_ROOT = Path(os.environ.get("ML_FLITO_DIR", str(PROJECT_ROOT / "ml-flito"))).expanduser().resolve()
DEMO_DIR = ML_FLITO_ROOT / "demos" / "flito"
WEB_DEMO_DIR = Path(__file__).resolve().parent
STUDIO_DIR = WEB_DEMO_DIR / "studio"
SAMPLES_DIR = WEB_DEMO_DIR / "samples"

if not DEMO_DIR.is_dir():
    sys.exit(
        f"Error: ml-flito not found at {ML_FLITO_ROOT}.\n"
        "Run `./setup.sh` first, or set ML_FLITO_DIR to an existing ml-flito checkout."
    )

os.chdir(ML_FLITO_ROOT)
if str(DEMO_DIR) not in sys.path:
    sys.path.insert(0, str(DEMO_DIR))

from fastapi import Form, HTTPException  # noqa: E402
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
import torch  # noqa: E402
import uvicorn  # noqa: E402

import fastapi_flito_demo as flito  # noqa: E402
import model_menu  # noqa: E402
from lito.eval_scripts.st_model_utils import checkpoint_cache_path  # noqa: E402
from lito.models import sdf_mesh, sparse_mesh_head  # noqa: E402


CURATED_SAMPLES = [
    {"id": "chair", "file": "chair.jpg", "title": "Lounge Chair", "subtitle": "Walnut & Leather"},
    {"id": "camera", "file": "camera.jpg", "title": "Rangefinder", "subtitle": "Silver & Brass"},
    {"id": "speaker", "file": "speaker.jpg", "title": "Hi-Fi Speaker", "subtitle": "Anodized Aluminum"},
]

QUALITY_PRESETS = {
    "fast": {
        "name": "flito_1step",
        "label": "Fast",
        "hint": "A few seconds · draft quality",
        "eta": "a few seconds",
    },
    "high": {
        "name": "flito_teacher_fm",
        "label": "High",
        "hint": "About 3 min · Teacher model",
        "eta": "about 3 minutes",
    },
}

studio_runtime: dict = {"args": None}
_quality_lock = threading.Lock()
DOWNLOAD_DIR = os.path.abspath(os.path.join("artifacts", "checkpoints"))


def _checkpoint_cached(name: str) -> bool:
    url = model_menu.resolve_checkpoint(name)
    if url.startswith(("http://", "https://")):
        path = checkpoint_cache_path(checkpoint_url=url, download_dir_root=DOWNLOAD_DIR)
        return os.path.isfile(path) and os.path.isfile(path + ".download_complete")
    return os.path.isfile(url)


def _slot_for_quality(quality: str):
    preset = QUALITY_PRESETS[quality]
    for slot in flito.model_slots.values():
        raw = f"{slot.display_name} {slot.checkpoint_url} {slot.checkpoint_filename or ''}".lower()
        if preset["name"] in raw:
            return slot
    return None


def _next_model_id() -> str:
    used = set(flito.model_slots.keys())
    i = 0
    while True:
        mid = chr(ord("a") + i) if i < 26 else f"m{i}"
        if mid not in used:
            return mid
        i += 1


def _pair_sdf_for_slot(slot) -> None:
    args = studio_runtime["args"]
    if args is None or args.sdf_mesh == "off" or flito.sdf["decoder"] is None:
        return
    mid = slot.model_id
    st_model = slot.st_model
    if getattr(st_model, "mesh_decoder_config", None) is None or slot.checkpoint_filename is None:
        flito.sdf["pairing"][mid] = dict(decoder_id=None, reason="the tokenizer has no mesh decoder", cell_sources=[])
        return
    if getattr(st_model, "voxel_decoder", None) is None:
        flito.sdf["pairing"][mid] = dict(decoder_id=None, reason="the tokenizer has no voxel decoder", cell_sources=[])
        return
    try:
        found = sdf_mesh.mesh_decoder_digest(
            checkpoint_filename=slot.checkpoint_filename,
            multi_generator=slot.multi_generator,
        )
    except KeyError:
        flito.sdf["pairing"][mid] = dict(
            decoder_id=None, reason="the checkpoint holds no mesh decoder weights", cell_sources=[]
        )
        return

    decoder_id = f"{found['digest'][:8]}@{slot.device}"
    decoder = flito.sdf["decoder"]
    if decoder_id not in decoder.mesh_decoders:
        own = getattr(st_model, "mesh_decoder", None)
        if own is None:
            own = sdf_mesh.load_mesh_decoder(
                checkpoint_filename=slot.checkpoint_filename,
                mesh_decoder_config=st_model.mesh_decoder_config,
                device=slot.device,
                multi_generator=slot.multi_generator,
                conv_backend=args.sdf_mesh_conv_backend,
            )["module"]
        decoder.mesh_decoders[decoder_id] = own
        if decoder.crop:
            sdf_mesh.drop_dense_grid(own)

    pairing = dict(decoder_id=decoder_id, reason=None, cell_sources=list(decoder.cell_sources))
    if decoder.finetuned_voxel_decoder is not None:
        try:
            encoder_digest = sdf_mesh.tensor_digest(st_model.fpoint_encoder.state_dict())
            first = next(
                flito.model_slots[m].st_model
                for m, p in flito.sdf["pairing"].items()
                if p.get("decoder_id") and "finetuned" in p.get("cell_sources", [])
            )
            if sdf_mesh.tensor_digest(first.fpoint_encoder.state_dict()) != encoder_digest:
                pairing["cell_sources"] = ["original"]
        except StopIteration:
            pairing["cell_sources"] = ["original"]
    flito.sdf["pairing"][mid] = pairing
    print(f"[SDF mesh] model {mid}: mesh decoder {decoder_id}, cells {pairing['cell_sources']}")


def _format_size(num_bytes: int) -> str:
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 ** 2:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes / (1024 ** 2):.1f} MB"


def _safe_result_id(name: str) -> bool:
    return bool(re.fullmatch(r"[a-z]_\d{8}_\d{6}_[0-9a-f]{8}", name))


def _format_result_label(result_id: str) -> str:
    match = re.fullmatch(r"[a-z]_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\d{2}_[0-9a-f]{8}", result_id)
    if match:
        y, mo, d, h, mi = match.groups()
        return f"{y}-{mo}-{d} {h}:{mi}"
    return result_id


def _quality_for_model_id(model_id: str) -> str:
    slot = flito.model_slots.get(model_id)
    if slot is None:
        return "fast"
    raw = f"{slot.display_name} {slot.checkpoint_url}".lower()
    return "high" if "teacher" in raw else "fast"


def list_library_items() -> list[dict]:
    results_root = Path(flito.RESULTS_DIR)
    assets_root = Path(flito.ASSETS_DIR)
    if not results_root.is_dir():
        return []

    seen: dict[str, dict] = {}
    for folder in results_root.iterdir():
        if not folder.is_dir() or not _safe_result_id(folder.name):
            continue
        input_png = folder / "input.png"
        ply = assets_root / f"{folder.name}.ply"
        if not input_png.is_file() or not ply.is_file():
            continue
        digest = hashlib.sha1(input_png.read_bytes()).hexdigest()[:10]
        model_id = folder.name.split("_", 1)[0]
        item = {
            "id": folder.name,
            "label": _format_result_label(folder.name),
            "quality": _quality_for_model_id(model_id),
            "modelId": model_id,
            "originalUrl": f"./library/{folder.name}/input.png",
            "cutoutUrl": f"./library/{folder.name}/input.png",
            "splatUrl": f"./assets/{folder.name}.ply",
            "plyUrl": f"./assets/{folder.name}.ply",
            "plyFilename": f"{folder.name}.ply",
            "plySize": _format_size(ply.stat().st_size),
            "createdAt": folder.stat().st_mtime,
        }
        prev = seen.get(digest)
        if prev is None:
            seen[digest] = item
        else:
            prev_rank = (1 if prev["quality"] == "high" else 0, prev["createdAt"])
            new_rank = (1 if item["quality"] == "high" else 0, item["createdAt"])
            if new_rank >= prev_rank:
                seen[digest] = item

    items = sorted(seen.values(), key=lambda x: x["createdAt"], reverse=True)
    for item in items:
        item.pop("createdAt", None)
    return items


def _quality_catalog() -> dict:
    models = []
    for quality, preset in QUALITY_PRESETS.items():
        slot = _slot_for_quality(quality)
        models.append(
            {
                "quality": quality,
                "label": preset["label"],
                "hint": preset["hint"],
                "eta": preset["eta"],
                "checkpoint": preset["name"],
                "loaded": slot is not None,
                "cached": slot is not None or _checkpoint_cached(preset["name"]),
                "model_id": None if slot is None else slot.model_id,
                "default_sampling_steps": None if slot is None else slot.default_sampling_steps,
                "default_cfg_scale": None if slot is None else slot.default_cfg_scale,
                "default_inference_mode": None if slot is None else slot.default_inference_mode,
                "default_ode_sampling_method": None if slot is None else slot.default_ode_sampling_method,
                "sdf_available": bool(slot and flito.sdf["pairing"].get(slot.model_id, {}).get("decoder_id")),
            }
        )
    return {"default": "fast", "qualities": models}


def ensure_quality_loaded(quality: str, progress: queue.Queue | None = None) -> dict:
    if quality not in QUALITY_PRESETS:
        raise ValueError(f"Unknown quality: {quality}")
    preset = QUALITY_PRESETS[quality]
    with _quality_lock:
        slot = _slot_for_quality(quality)
        if slot is not None:
            return {"quality": quality, "model_id": slot.model_id, "already_loaded": True}

        args = studio_runtime["args"]
        if args is None:
            raise RuntimeError("Server is still starting")

        url = model_menu.resolve_checkpoint(preset["name"])
        cached = _checkpoint_cached(preset["name"])
        if progress is not None:
            progress.put(
                {
                    "type": "progress",
                    "step": "download" if not cached else "load",
                    "message": (
                        f"Downloading {preset['label']} weights (~{model_menu.model_by_name(preset['name'])['size_gb']} GB)…"
                        if not cached
                        else f"Loading {preset['label']} model…"
                    ),
                    "progress": 12 if not cached else 40,
                }
            )

        print(f"\n[Quality:{quality}] Loading {url}…")
        model_id = _next_model_id()
        device = args.device[0] if args.device else flito._auto_device()
        if not isinstance(device, torch.device):
            device = torch.device(device)

        if progress is not None:
            progress.put(
                {
                    "type": "progress",
                    "step": "load",
                    "message": f"Loading {preset['label']} onto {device}…",
                    "progress": 55,
                }
            )

        slot = flito.load_model_slot(
            model_id=model_id,
            checkpoint_url=url,
            device=device,
            gs_decoder_backend_arg=args.gs_decoder_backend,
            dino_backend_arg=args.dino_backend,
            download_dir_root=DOWNLOAD_DIR,
            multi_sampler=None,
            name=None,
        )
        if args.img_resolution:
            slot.cond_px = int(args.img_resolution)
        flito.model_slots[model_id] = slot
        _pair_sdf_for_slot(slot)
        print(f"[Quality:{quality}] Ready as model {model_id}")
        return {"quality": quality, "model_id": model_id, "already_loaded": False}


def configure_studio_routes() -> None:
    """Mount FLiTo Studio UI at `/` and keep upstream UI at `/classic`."""
    app = flito.app

    # Remove the default `/` GET route so our minimalist Studio page takes precedence
    app.router.routes = [
        r for r in app.router.routes
        if not (getattr(r, "path", None) == "/" and "GET" in getattr(r, "methods", set()))
    ]

    STUDIO_DIR.mkdir(parents=True, exist_ok=True)
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)

    app.mount("/studio", StaticFiles(directory=str(STUDIO_DIR)), name="studio")
    app.mount("/samples", StaticFiles(directory=str(SAMPLES_DIR)), name="samples")

    @app.get("/", response_class=HTMLResponse)
    async def studio_index():
        html_path = WEB_DEMO_DIR / "index.html"
        return html_path.read_text(encoding="utf-8")

    @app.get("/classic", response_class=HTMLResponse)
    async def classic_index():
        html_path = DEMO_DIR / "templates" / "index_flito.html"
        return html_path.read_text(encoding="utf-8")

    @app.get("/api/samples")
    async def list_samples():
        items = []
        seen = set()
        for entry in CURATED_SAMPLES:
            fpath = SAMPLES_DIR / entry["file"]
            if fpath.is_file():
                seen.add(entry["file"])
                items.append({
                    "id": entry["id"],
                    "title": entry["title"],
                    "subtitle": entry["subtitle"],
                    "url": f"./samples/{entry['file']}",
                })
        # Also include any additional user-placed images in web_demo/samples/
        for fpath in sorted(SAMPLES_DIR.iterdir()):
            if fpath.name in seen or not fpath.is_file():
                continue
            if fpath.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
                items.append({
                    "id": fpath.stem,
                    "title": fpath.stem.replace("_", " ").replace("-", " ").title(),
                    "subtitle": "Sample",
                    "url": f"./samples/{fpath.name}",
                })
        return {"samples": items}

    @app.get("/api/qualities")
    async def list_qualities():
        return _quality_catalog()

    @app.get("/api/library")
    async def library():
        return {"items": list_library_items()}

    @app.get("/library/{result_id}/input.png")
    async def library_input(result_id: str):
        if not _safe_result_id(result_id):
            raise HTTPException(status_code=404, detail="Not found")
        path = Path(flito.RESULTS_DIR) / result_id / "input.png"
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Not found")
        return FileResponse(path, media_type="image/png")

    @app.delete("/api/library/{result_id}")
    async def delete_library_item(result_id: str):
        if not _safe_result_id(result_id):
            raise HTTPException(status_code=404, detail="Not found")
        folder = Path(flito.RESULTS_DIR) / result_id
        assets = Path(flito.ASSETS_DIR)
        removed = []
        if folder.is_dir():
            shutil.rmtree(folder)
            removed.append(str(folder))
        for path in assets.glob(f"{result_id}.*"):
            path.unlink(missing_ok=True)
            removed.append(path.name)
        if not removed and not folder.exists():
            raise HTTPException(status_code=404, detail="Not found")
        return {"ok": True, "id": result_id}

    @app.post("/api/ensure-quality")
    async def ensure_quality(quality: str = Form("fast")):
        quality = quality.strip().lower()
        if quality not in QUALITY_PRESETS:
            raise HTTPException(status_code=400, detail=f"Unknown quality: {quality}")

        updates: queue.Queue = queue.Queue()
        done = object()

        def work():
            try:
                result = ensure_quality_loaded(quality, progress=updates)
                slot = flito.model_slots[result["model_id"]]
                updates.put(
                    {
                        "type": "complete",
                        "quality": quality,
                        "model_id": slot.model_id,
                        "already_loaded": result["already_loaded"],
                        "display_name": slot.display_name,
                        "default_sampling_steps": slot.default_sampling_steps,
                        "default_cfg_scale": slot.default_cfg_scale,
                        "default_inference_mode": slot.default_inference_mode,
                        "default_ode_sampling_method": slot.default_ode_sampling_method,
                        "sdf_available": bool(flito.sdf["pairing"].get(slot.model_id, {}).get("decoder_id")),
                        "catalog": _quality_catalog(),
                    }
                )
            except Exception as e:  # noqa: BLE001
                updates.put({"type": "error", "message": str(e)})
            finally:
                updates.put(done)

        def event_generator():
            threading.Thread(target=work, daemon=True).start()
            while True:
                update = updates.get()
                if update is done:
                    return
                yield f"data: {json.dumps(update)}\n\n"

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="FLiTo Studio — Minimalist 3D Demo Server")
    parser.add_argument("--port", type=int, default=8000, help="Port to serve on (default: 8000)")
    parser.add_argument("--host", type=str, default="0.0.0.0", help="Host to bind (default: 0.0.0.0)")
    parser.add_argument(
        "--checkpoint_url",
        type=str,
        nargs="+",
        default=[model_menu.DEFAULT_MODEL],
        help="Model checkpoint(s) by short name (flito_1step, flito_4step_dmdinit, flito_4step_mfinit, flito_teacher_fm), path, or URL.",
    )
    parser.add_argument("--rembg_model", type=str, default=flito.rembg_model_name)
    parser.add_argument("--rembg_device", type=str, default=flito.rembg_device, choices=["auto", "mps", "cpu"])
    parser.add_argument("--rembg_threads", type=int, default=flito.rembg_threads)
    parser.add_argument("--first_splat_format", type=str, default=flito.first_splat_format, choices=["ply", "spz"])
    parser.add_argument("--device", type=str, nargs="+", default=None)
    parser.add_argument("--img_resolution", type=int, default=None)
    parser.add_argument("--gs_decoder_backend", type=str, default="auto", choices=["auto", "mlx", "torch"])
    parser.add_argument("--dino_backend", type=str, default="auto", choices=["auto", "mlx", "torch"])
    parser.add_argument("--name", type=str, nargs="+", default=None)
    parser.add_argument("--multi_sampler", type=str, nargs="+", default=None)
    parser.add_argument("--sdf_mesh", type=str, default="auto", choices=["auto", "off"])
    parser.add_argument("--voxel_decoder_checkpoint_url", type=str, default=flito.FINETUNED_VOXEL_DECODER_URL)
    parser.add_argument("--sdf_mesh_conv_backend", type=str, default="auto", choices=list(sparse_mesh_head.CONV_BACKENDS))
    parser.add_argument("--sdf_mesh_flexicubes_device", type=str, default=None)
    parser.add_argument("--no_sdf_mesh_warmup", action="store_true")
    parser.add_argument("--enable_pbr_mesh", action="store_true")
    parser.add_argument("--pbr_mesh_head_checkpoint_url", type=str, default=flito.PBR_MESH_HEAD_URL)
    parser.add_argument("--pbr_mesh_backend", type=str, default="auto", choices=["auto", "torch", "mlx"])
    parser.add_argument("--pbr_mesh_dtype", type=str, default="auto", choices=["auto", "float32", "float16"])
    parser.add_argument("--no_pbr_mesh_warmup", action="store_true")
    parser.add_argument("--no_warmup", action="store_true", help="Skip startup dummy warmup for faster launch")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()

    studio_runtime["args"] = args
    flito.rembg_model_name = args.rembg_model
    flito.rembg_device = args.rembg_device
    flito.rembg_threads = args.rembg_threads
    flito.first_splat_format = args.first_splat_format

    os.makedirs(flito.RESULTS_DIR, exist_ok=True)
    os.makedirs(flito.ASSETS_DIR, exist_ok=True)

    print("=" * 64)
    print("  FLiTo Studio — Minimalist Image-to-3D Demo Server")
    print("=" * 64)

    checkpoint_urls = flito.choose_checkpoints(args)
    if checkpoint_urls is None:
        print("No model picked; exiting.")
        sys.exit(0)

    try:
        flito.get_rembg_session()
    except RuntimeError as e:
        sys.exit(f"[Background removal] {e}")

    model_ids = [chr(ord("a") + i) for i in range(len(checkpoint_urls))]

    if args.device:
        devices = [torch.device(d) for d in args.device]
    else:
        devices = [flito._auto_device()] * len(checkpoint_urls)

    multi_samplers = (
        [None if s == "" or s.lower() == "none" else s for s in args.multi_sampler]
        if args.multi_sampler
        else [None] * len(checkpoint_urls)
    )
    names = [n if n else None for n in args.name] if args.name else [None] * len(checkpoint_urls)

    for model_id, checkpoint_url, device, multi_sampler, name in zip(
        model_ids, checkpoint_urls, devices, multi_samplers, names
    ):
        print(f"\n[Model:{model_id.upper()}] Loading {checkpoint_url} on {device}...")
        flito.model_slots[model_id] = flito.load_model_slot(
            model_id=model_id,
            checkpoint_url=checkpoint_url,
            device=device,
            gs_decoder_backend_arg=args.gs_decoder_backend,
            dino_backend_arg=args.dino_backend,
            download_dir_root=os.path.abspath(os.path.join("artifacts", "checkpoints")),
            multi_sampler=multi_sampler,
            name=name,
        )

    if args.img_resolution:
        for slot in flito.model_slots.values():
            slot.cond_px = int(args.img_resolution)

    flito.setup_sdf_mesh(args)
    if args.enable_pbr_mesh:
        flito.setup_pbr_mesh(args)

    if not args.no_warmup:
        print("\n[Warmup] Running one warm-up pass for optimal first-click speed...")
        resolutions = sorted({slot.cond_px for slot in flito.model_slots.values()})
        dummy_img = Image.fromarray(
            np.random.randint(0, 255, (resolutions[-1], resolutions[-1], 3), dtype=np.uint8)
        )
        warmup_by_px = {
            px: d["rgba"]
            for px, d in flito.preprocess_image_at(
                dummy_img, img_resolutions=resolutions, crop=False, remove_bg=False
            ).items()
        }
        flito.preprocess_image(
            dummy_img, crop=False, remove_bg=True, img_resolution=resolutions[0], decontaminate=True
        )
        for slot in flito.model_slots.values():
            for update in flito.generate_3d_with_progress(
                slot=slot,
                sampling_steps=slot.default_sampling_steps,
                cfg_scale=slot.default_cfg_scale,
                cond_rgba=warmup_by_px[slot.cond_px],
                compress_spz=False,
                inference_mode=slot.default_inference_mode,
                ode_sampling_method=slot.default_ode_sampling_method,
            ):
                if update["type"] == "complete":
                    print(f"  [Warmup:{slot.model_id}] Ready in {update['total_time']:.2f}s")
                elif update["type"] == "error":
                    print(f"  [Warmup:{slot.model_id}] Error: {update['message']}")

        latest = {r["model_id"]: rid for rid, r in flito.mesh_tokens["results"].items()}
        if flito.sdf["decoder"] is not None and not args.no_sdf_mesh_warmup:
            warmed = set()
            for mid, p in flito.sdf["pairing"].items():
                if p["decoder_id"] is None or p["decoder_id"] in warmed or mid not in latest:
                    continue
                warmed.add(p["decoder_id"])
                t0 = time.time()
                for update in flito.decode_sdf_mesh_with_progress(result_id=latest[mid], model_id=mid):
                    if update["type"] == "complete":
                        print(f"  [Warmup:SDF:{mid}] Ready in {time.time() - t0:.2f}s")

    configure_studio_routes()

    print(f"\n  FLiTo Studio is live at:  http://localhost:{args.port}")
    print(f"  Classic debug UI at:      http://localhost:{args.port}/classic")
    print("=" * 64)

    uvicorn.run(flito.app, host=args.host, port=int(args.port), log_level="info")


if __name__ == "__main__":
    main()

# FLiTo Studio

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

A minimalist, gallery-style Web UI for single-image-to-3D generation powered by Apple's [FLiTo](https://github.com/apple-aiml-research/ml-flito).

FLiTo Studio wraps the official `ml-flito` FastAPI inference engine **without modifying any upstream files**—serving a full-bleed 3D studio experience at `/` while keeping the original developer interface available at `/classic`.

---

## Features

- **Single Image to 3D in Seconds** — Drag and drop an image, paste directly from the clipboard (`Cmd+V` / `Ctrl+V`), pick a file, or try one of the built-in studio samples.
- **Fast & High Quality Modes** — Defaults to the 1-step FLiTo generator (`flito_1step`) for rapid iteration, with one-click on-demand switching to the 25-step Flow-Matching Teacher (`flito_teacher_fm`).
- **Dual 3D Representations** — Inspect live **3D Gaussians** (Three.js + Spark) and decode textured **SDF Meshes** (FlexiCubes) on demand.
- **Studio Shading & Photo-Based IBL** — Switch mesh shading between *Studio PBR*, *Diffuse*, *Albedo*, *Normal*, and *Wireframe*, and relight PBR meshes using preset environments or image-based lighting extracted from the input photo.
- **One-Click Exports** — Download full-precision `.PLY` splats, compressed `.SPZ` splats (~10× smaller for web), or textured `.GLB` meshes.
- **Local Asset Inspector** — Drop local `.ply`, `.spz`, or `.glb` files straight onto the viewport to preview them immediately.
- **Gallery Experience** — Obsidian dark & Alabaster light themes, automatic turntable showcase, persistent local history rail, original-vs-cutout lightbox comparison, and distraction-free Presentation Mode.
- **Non-Invasive Architecture** — Keeps upstream `ml-flito` completely untouched so you can pull upstream updates cleanly.

---

## Prerequisites

FLiTo Studio runs wherever Apple's `ml-flito` demo runs:

- **macOS 14+ on Apple Silicon** (uses MLX & MPS)
- **Linux with an NVIDIA GPU** (CUDA 12.8+, e.g., A100, H100, B200, L40S)
- `git` and `bash` (environment management is handled automatically via `pixi` or an existing `ml-flito/.venv`)

> **Note on first run:** On first startup, `ml-flito` downloads pretrained weights (~8 GB total, including `flito_1step`, the LiTo voxel decoder, DINOv2, and BRIA RMBG-2.0) into `ml-flito/artifacts/checkpoints/` and caches them for subsequent runs. Switching to **High** quality downloads `flito_teacher_fm.ckpt` (~3.6 GB) on demand.

---

## Quick Start

### 1. Clone this repository

```bash
git clone https://github.com/hqman/flito-studio.git
cd flito-studio
```

### 2. Install `ml-flito` and its environment

Run the bootstrap script, which clones [`apple-aiml-research/ml-flito`](https://github.com/apple-aiml-research/ml-flito) (with submodules) into `./ml-flito` and runs Apple's setup script for your platform:

```bash
./setup.sh
```

> **Already have `ml-flito` cloned elsewhere?** Skip `./setup.sh` and point to your existing checkout with `ML_FLITO_DIR=/path/to/ml-flito ./start_demo.sh`.

#### Optional macOS Accelerations

Inside `ml-flito/`, you can enable optional speedups from upstream:

```bash
cd ml-flito

# Faster SDF and PBR mesh decoding via Metal FlexGEMM (requires Xcode Metal Toolchain)
pixi run setup_mtlgemm

# Run BRIA RMBG-2.0 background removal on Apple GPU instead of CPU
# (accept model terms at https://huggingface.co/briaai/RMBG-2.0 first)
pixi run hf auth login
```

### 3. Launch FLiTo Studio

```bash
./start_demo.sh
```

Then open:
- **Studio UI:** [http://localhost:8000](http://localhost:8000)
- **Upstream Classic UI:** [http://localhost:8000/classic](http://localhost:8000/classic)

If running on a remote Linux machine, forward port `8000` over SSH:

```bash
ssh -L 8000:localhost:8000 <remote-host>
```

---

## Configuration & CLI Options

### Environment Variables (`start_demo.sh`)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8000` | Port to serve the web UI on |
| `MODEL` | `flito_1step` | Initial checkpoint (`flito_1step`, `flito_4step_dmdinit`, `flito_4step_mfinit`, `flito_teacher_fm`, local path, or URL) |
| `ML_FLITO_DIR` | `./ml-flito` | Path to your `ml-flito` checkout |
| `PYTHON_BIN` | *(auto-detected)* | Explicit Python binary override (otherwise checks `.venv`, then `pixi`) |
| `PIXI_ENV` | *(auto-detected)* | Pixi environment name (`default` or `infer`) |

### Extra Server Flags

Any arguments passed to `./start_demo.sh` are forwarded directly to `web_demo/server.py` (which mirrors upstream `fastapi_flito_demo.py` flags):

```bash
# Start on a custom port and skip startup dummy warmup for faster launch
PORT=8080 ./start_demo.sh --no_warmup

# Start directly with the 4-step generator
MODEL=flito_4step_dmdinit ./start_demo.sh

# Disable SDF mesh decoding to reduce memory usage
./start_demo.sh --sdf_mesh off
```

Run `./start_demo.sh --help` to inspect all supported flags.

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Toggle turntable auto-rotation |
| `R` | Reset camera view |
| `H` | Toggle Presentation (Zen) mode |
| `F` | Toggle fullscreen |
| `Cmd+V` / `Ctrl+V` | Paste an image from the clipboard to generate 3D |
| `Esc` | Close lightbox, exit Presentation mode, or dismiss popovers |

---

## Adding Custom Studio Samples

Drop any `.png`, `.jpg`, `.jpeg`, or `.webp` image into `web_demo/samples/` and refresh the page—it will automatically appear in the Studio Samples grid alongside the three bundled objects (`chair.jpg`, `camera.jpg`, `speaker.jpg`).

---

## Project Structure

```text
.
├── setup.sh                  # Clones apple-aiml-research/ml-flito and installs dependencies
├── start_demo.sh             # Portable launcher (auto-detects .venv or pixi)
├── web_demo/
│   ├── server.py             # FastAPI wrapper around upstream ml-flito inference engine
│   ├── index.html            # FLiTo Studio single-page gallery interface
│   ├── studio/
│   │   ├── app.js            # Pipeline orchestration, SSE streaming, library & UI state
│   │   ├── viewer.js         # Three.js + Spark Gaussian Splat & PBR GLB viewer
│   │   └── style.css         # Obsidian Dark & Alabaster Light spatial minimalist theme
│   └── samples/              # Bundled sample images (chair, camera, speaker)
├── ml-flito/                 # (gitignored) Upstream Apple ml-flito checkout & checkpoints
├── LICENSE                   # MIT + NO CLAUDE License (MITNC-1.0) for FLiTo Studio code
└── README.md
```

---

## Credits & Licensing

- **FLiTo Studio** (`web_demo/`, `start_demo.sh`, `setup.sh`) is released under the [MIT + NO CLAUDE License (`MITNC-1.0`)](LICENSE).
- **Inference Engine & Models:** Built on top of Apple's [FLiTo (`apple-aiml-research/ml-flito`)](https://github.com/apple-aiml-research/ml-flito) and [LiTo](https://github.com/apple/ml-lito). Please review Apple's repository `LICENSE`, `LICENSE_MODEL`, and `LICENSE_DATA` before commercial or redistribution use.
- **Background Removal:** Uses [BRIA RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) via `ml-flito`, which is licensed for **non-commercial use only**.
- **3D Rendering:** Powered by [Three.js](https://threejs.org/) and [Spark (`@sparkjsdev/spark`)](https://github.com/sparkjsdev/spark).

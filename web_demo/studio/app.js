import { StudioViewer } from "./viewer.js";

const $ = (id) => document.getElementById(id);

// ---- DOM References ----
const canvas = $("viewerCanvas");
const dropOverlay = $("dropOverlay");
const statusDot = $("statusDot");
const modelBadgeText = $("modelBadgeText");
const turntableBtn = $("turntableBtn");
const resetCamBtn = $("resetCamBtn");
const themeBtn = $("themeBtn");
const zenBtn = $("zenBtn");
const zenExitBtn = $("zenExitBtn");
const fullscreenBtn = $("fullscreenBtn");

const statusPill = $("statusPill");
const statusLabel = $("statusLabel");
const statusTimer = $("statusTimer");
const statusBarFill = $("statusBarFill");

const historyRail = $("historyRail");
const historyList = $("historyList");
const addNewBtn = $("addNewBtn");

const emptyState = $("emptyState");
const emptyUploadBtn = $("emptyUploadBtn");
const emptySamplesBlock = $("emptySamplesBlock");
const emptySamplesGrid = $("emptySamplesGrid");

const dock = $("dock");
const inputChip = $("inputChip");
const inputThumb = $("inputThumb");
const inputPopover = $("inputPopover");
const popoverUploadBtn = $("popoverUploadBtn");
const refOriginalImg = $("refOriginalImg");
const refCutoutImg = $("refCutoutImg");
const refOriginalBtn = $("refOriginalBtn");
const refCutoutBtn = $("refCutoutBtn");
const imageLightbox = $("imageLightbox");
const lightboxImg = $("lightboxImg");
const lightboxCaption = $("lightboxCaption");
const lightboxCloseBtn = $("lightboxCloseBtn");
const popoverSamplesWrap = $("popoverSamplesWrap");
const popoverSamplesGrid = $("popoverSamplesGrid");

const modeSplatBtn = $("modeSplatBtn");
const modeMeshBtn = $("modeMeshBtn");
const modeMeshLabel = $("modeMeshLabel");
const meshControls = $("meshControls");
const meshShadeSelect = $("meshShadeSelect");
const meshLightWrap = $("meshLightWrap");
const meshLightSelect = $("meshLightSelect");

const emptyQualityFastBtn = $("emptyQualityFastBtn");
const emptyQualityHighBtn = $("emptyQualityHighBtn");
const emptyQualityHint = $("emptyQualityHint");
const qualityFastBtn = $("qualityFastBtn");
const qualityHighBtn = $("qualityHighBtn");
const settingsQualityNote = $("settingsQualityNote");

const regenBtn = $("regenBtn");
const settingsBtn = $("settingsBtn");
const settingsPopover = $("settingsPopover");
const telemetryMeta = $("telemetryMeta");
const optRemoveBg = $("optRemoveBg");
const optCrop = $("optCrop");
const optDecontaminate = $("optDecontaminate");
const optSteps = $("optSteps");
const optStepsVal = $("optStepsVal");

const exportBtn = $("exportBtn");
const exportPopover = $("exportPopover");
const dlPlyBtn = $("dlPlyBtn");
const dlSpzBtn = $("dlSpzBtn");
const dlGlbBtn = $("dlGlbBtn");
const dlPlyMeta = $("dlPlyMeta");
const dlSpzMeta = $("dlSpzMeta");
const dlGlbMeta = $("dlGlbMeta");

const fileInput = $("fileInput");

// ---- Viewer & App State ----
const viewer = new StudioViewer(canvas);

const QUALITY_HINTS = {
  fast: "A few seconds · draft quality",
  high: "About 3 min · Teacher model",
};

const state = {
  model: null,
  models: {},
  quality: "fast",
  sdfAvailable: false,
  firstSplatFormat: "ply",
  busy: false,
  turntable: true, // Gentle demo showcase orbit on by default once loaded
  theme: localStorage.getItem("flito-studio-theme") || "dark",
  zen: false,
  samples: [],
  history: [],
  activeId: null,
  // Current pipeline state
  currentFile: null,
  currentOriginalUrl: null,
  currentPreprocessId: null,
  currentCutoutDataUrl: null,
  currentEnvBase64: null,
  // Status timer
  _timerStart: 0,
  _timerInterval: null,
  _hidePillTimeout: null,
};

// ---- Helpers ----
function setTheme(theme) {
  state.theme = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", state.theme);
  localStorage.setItem("flito-studio-theme", state.theme);
  viewer.setTheme(state.theme);
}

function setTurntable(enabled) {
  state.turntable = Boolean(enabled);
  turntableBtn.classList.toggle("active", state.turntable);
  viewer.setTurntable(state.turntable);
}

function setZen(enabled) {
  state.zen = Boolean(enabled);
  document.body.classList.toggle("zen-mode", state.zen);
  if (state.zen) closeAllPopovers();
}

function closeLightbox() {
  imageLightbox.classList.remove("open");
  imageLightbox.setAttribute("aria-hidden", "true");
  lightboxImg.removeAttribute("src");
}

function openLightbox(src, caption) {
  if (!src) return;
  lightboxImg.src = src;
  lightboxImg.alt = caption;
  lightboxCaption.textContent = caption;
  imageLightbox.classList.add("open");
  imageLightbox.setAttribute("aria-hidden", "false");
}

function closeAllPopovers(except = null) {
  [inputPopover, settingsPopover, exportPopover].forEach((p) => {
    if (p !== except) p.classList.remove("open");
  });
  settingsBtn.classList.toggle("active", settingsPopover.classList.contains("open"));
}

function togglePopover(pop) {
  const willOpen = !pop.classList.contains("open");
  closeAllPopovers(willOpen ? pop : null);
  pop.classList.toggle("open", willOpen);
  settingsBtn.classList.toggle("active", settingsPopover.classList.contains("open"));
}

function showStatus(label, progressPct = 15, { startTimer = false } = {}) {
  clearTimeout(state._hidePillTimeout);
  statusPill.classList.remove("done");
  statusPill.classList.add("visible");
  statusLabel.textContent = label;
  statusBarFill.style.width = `${Math.max(4, Math.min(100, progressPct))}%`;
  statusDot.classList.remove("ready");
  statusDot.classList.add("busy");

  if (startTimer) {
    state._timerStart = performance.now();
    statusTimer.textContent = "0.0s";
    clearInterval(state._timerInterval);
    state._timerInterval = setInterval(() => {
      const elapsed = (performance.now() - state._timerStart) / 1000;
      statusTimer.textContent = `${elapsed.toFixed(1)}s`;
    }, 100);
  }
}

function finishStatus(label, totalSeconds = null) {
  clearInterval(state._timerInterval);
  const secs =
    totalSeconds !== null ? totalSeconds : (performance.now() - state._timerStart) / 1000;
  statusLabel.textContent = label;
  statusTimer.textContent = `${secs.toFixed(2)}s`;
  statusBarFill.style.width = "100%";
  statusPill.classList.add("done");
  statusDot.classList.remove("busy");
  statusDot.classList.add("ready");

  clearTimeout(state._hidePillTimeout);
  state._hidePillTimeout = setTimeout(() => {
    statusPill.classList.remove("visible");
  }, 2600);
}

function hideStatusImmediate() {
  clearInterval(state._timerInterval);
  clearTimeout(state._hidePillTimeout);
  statusPill.classList.remove("visible", "done");
  statusDot.classList.remove("busy");
  statusDot.classList.add("ready");
}

function setBusy(busy) {
  state.busy = busy;
  regenBtn.disabled = busy || !state.currentPreprocessId;
  modeMeshBtn.disabled = busy || !state.sdfAvailable || !getActiveItem()?.resultId;
  [qualityFastBtn, qualityHighBtn].forEach((btn) => {
    if (btn) btn.disabled = busy;
  });
  if (state.model?.runs_on_apple_gpu) {
    viewer.setPaused(busy);
  }
}

function getActiveItem() {
  return state.history.find((h) => h.id === state.activeId) || null;
}

function triggerDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function formatModelLabel(m) {
  const raw = (m.display_name || m.checkpoint_name || "FLiTo").toLowerCase();
  let tag = "FLiTo";
  if (raw.includes("1step") || m.default_sampling_steps === 1) tag = "1-Step";
  else if (raw.includes("4step")) tag = "4-Step";
  else if (raw.includes("teacher")) tag = "Teacher";
  else tag = m.display_name || "FLiTo";
  const engine = m.runs_on_apple_gpu ? "Apple Silicon MLX" : m.device.toUpperCase();
  return `${tag} · ${engine}`;
}

function qualityOfModel(m) {
  const raw = `${m.display_name || ""} ${m.checkpoint_name || ""}`.toLowerCase();
  if (raw.includes("teacher")) return "high";
  if (raw.includes("1step") || m.default_sampling_steps === 1) return "fast";
  return "fast";
}

function syncQualityUI() {
  const isHigh = state.quality === "high";
  [emptyQualityFastBtn, qualityFastBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("active", !isHigh);
    btn.setAttribute("aria-selected", String(!isHigh));
  });
  [emptyQualityHighBtn, qualityHighBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("active", isHigh);
    btn.setAttribute("aria-selected", String(isHigh));
  });
  if (emptyQualityHint) emptyQualityHint.textContent = QUALITY_HINTS[state.quality];
  if (settingsQualityNote) {
    settingsQualityNote.textContent = isHigh
      ? "High uses the Teacher (25 steps, about 3 min). First use downloads ~3.6 GB."
      : "Fast uses the 1-step model. High loads the Teacher (about 3 min).";
  }
  const m = state.models[state.quality];
  const fallbackSteps = isHigh ? 25 : 1;
  if (optSteps && document.activeElement !== optSteps) {
    optSteps.value = String(m?.default_sampling_steps || fallbackSteps);
    optStepsVal.textContent = optSteps.value;
  }
  if (m) {
    modelBadgeText.textContent = `${isHigh ? "High" : "Fast"} · ${formatModelLabel(m)}`;
  } else {
    modelBadgeText.textContent = isHigh ? "High · loads on generate" : "Fast";
  }
}

function setQuality(quality) {
  state.quality = quality === "high" ? "high" : "fast";
  const loaded = state.models[state.quality];
  if (loaded) {
    state.model = loaded;
    state.sdfAvailable = Boolean(loaded.sdf_mesh?.decoder_id);
  }
  syncQualityUI();
}

async function readSse(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      onEvent(JSON.parse(line.slice(6)));
    }
  }
}

async function ensureQualityReady(quality) {
  const formData = new FormData();
  formData.append("quality", quality);
  const res = await fetch("./api/ensure-quality", { method: "POST", body: formData });
  if (!res.ok) throw new Error(`Could not load ${quality} model (${res.status})`);

  let completed = null;
  await readSse(res, (data) => {
    if (data.type === "error") throw new Error(data.message || "Failed to load model");
    if (data.type === "progress") {
      showStatus(data.message || "Loading model…", data.progress || 20);
    } else if (data.type === "complete") {
      completed = data;
    }
  });
  if (!completed) throw new Error("Model load ended before completion");

  const model = {
    model_id: completed.model_id,
    display_name: completed.display_name,
    checkpoint_name: completed.display_name,
    default_sampling_steps: completed.default_sampling_steps,
    default_cfg_scale: completed.default_cfg_scale,
    default_inference_mode: completed.default_inference_mode,
    default_ode_sampling_method: completed.default_ode_sampling_method,
    sdf_mesh: { decoder_id: completed.sdf_available ? "ready" : null },
    runs_on_apple_gpu: state.model?.runs_on_apple_gpu ?? true,
    device: state.model?.device || "mps",
  };
  state.models[quality] = model;
  state.model = model;
  state.sdfAvailable = Boolean(completed.sdf_available);
  syncQualityUI();
  return model;
}

// ---- Render UI Sync ----
function syncDockForItem(item) {
  if (!item) {
    dock.classList.add("hidden");
    emptyState.classList.remove("hidden");
    return;
  }

  emptyState.classList.add("hidden");
  dock.classList.remove("hidden");

  inputThumb.src = item.cutoutDataUrl || item.originalUrl;
  refOriginalImg.src = item.originalUrl;
  refCutoutImg.src = item.cutoutDataUrl || item.originalUrl;

  const isMesh = item.viewMode === "mesh" && Boolean(item.glbUrl);
  modeSplatBtn.classList.toggle("active", !isMesh);
  modeSplatBtn.setAttribute("aria-selected", String(!isMesh));
  modeMeshBtn.classList.toggle("active", isMesh);
  modeMeshBtn.setAttribute("aria-selected", String(isMesh));
  modeMeshBtn.disabled = state.busy || !state.sdfAvailable || !item.resultId;
  modeMeshLabel.textContent = item.glbUrl ? "SDF Mesh" : "SDF Mesh";

  meshControls.classList.toggle("hidden", !isMesh);
  meshLightWrap.classList.toggle("hidden", meshShadeSelect.value !== "pbr");

  regenBtn.disabled = state.busy || !item.preprocessId;
  telemetryMeta.textContent = item.totalTime ? `${item.totalTime.toFixed(2)}s` : "";

  // Export menu details
  dlPlyBtn.disabled = !item.plyUrl;
  dlPlyMeta.textContent = item.plySize ? `Full precision · ${item.plySize}` : "Not available";

  dlSpzBtn.disabled = !item.plyFilename && !item.spzUrl;
  dlSpzMeta.textContent = item.spzSize
    ? `Compressed · ${item.spzSize}`
    : "Compress on download (~1s)";

  dlGlbBtn.disabled = !state.sdfAvailable && !item.glbUrl;
  dlGlbMeta.textContent = item.glbSize
    ? `Textured mesh · ${item.glbSize}`
    : item.resultId
      ? "Decode & download GLB"
      : "Unavailable";

  // Photo lighting option availability
  const photoOpt = meshLightSelect.querySelector('option[value="photo"]');
  if (photoOpt) {
    photoOpt.disabled = !item.envBase64;
  }
}

function renderHistoryRail() {
  if (state.history.length === 0) {
    historyRail.classList.remove("visible");
    historyList.replaceChildren();
    return;
  }
  historyRail.classList.add("visible");
  historyList.replaceChildren(
    ...state.history.map((item) => {
      const wrap = document.createElement("div");
      wrap.className = `history-item${item.id === state.activeId ? " active" : ""}`;
      wrap.title = item.label || "Generated 3D";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-thumb";
      const img = document.createElement("img");
      img.src = item.cutoutDataUrl || item.originalUrl;
      img.alt = item.label || "Object";
      btn.appendChild(img);
      btn.addEventListener("click", () => selectHistoryItem(item.id));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "history-delete";
      del.title = "Delete";
      del.setAttribute("aria-label", `Delete ${item.label || "object"}`);
      del.innerHTML = `<svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`;
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteHistoryItem(item.id);
      });
      wrap.append(btn, del);
      return wrap;
    })
  );
}

async function deleteHistoryItem(id) {
  if (state.busy) return;
  const item = state.history.find((h) => h.id === id);
  if (!item) return;
  const label = item.label || "this object";
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;

  if (/^[a-z]_\d{8}_\d{6}_[0-9a-f]{8}$/.test(item.id)) {
    try {
      const res = await fetch(`./api/library/${item.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`Delete failed (${res.status})`);
    } catch (err) {
      console.error(err);
      showStatus(`Could not delete: ${err.message}`, 100);
      setTimeout(() => hideStatusImmediate(), 2800);
      return;
    }
  }

  const wasActive = state.activeId === id;
  state.history = state.history.filter((h) => h.id !== id);
  if (!wasActive) {
    renderHistoryRail();
    return;
  }
  viewer.clearSplat();
  viewer.clearMesh();
  if (state.history.length === 0) {
    state.activeId = null;
    state.currentFile = null;
    state.currentOriginalUrl = null;
    state.currentPreprocessId = null;
    state.currentCutoutDataUrl = null;
    state.currentEnvBase64 = null;
    renderHistoryRail();
    syncDockForItem(null);
    emptyState.classList.remove("hidden");
    return;
  }
  await selectHistoryItem(state.history[0].id);
}

async function selectHistoryItem(id) {
  if (state.busy) return;
  const item = state.history.find((h) => h.id === id);
  if (!item) return;
  if (state.activeId === id && dock && !dock.classList.contains("hidden")) return;

  state.activeId = id;
  state.currentFile = item.file || null;
  state.currentOriginalUrl = item.originalUrl;
  state.currentPreprocessId = item.preprocessId;
  state.currentCutoutDataUrl = item.cutoutDataUrl;
  state.currentEnvBase64 = item.envBase64;

  viewer.setEnvironmentPhoto(item.envBase64 || null);
  viewer.clearMesh();

  if (item.splatUrl) {
    viewer.loadSplatFromUrl(new URL(item.splatUrl, window.location.href).href);
  }
  if (item.glbUrl) {
    await viewer.loadMeshFromUrl(new URL(item.glbUrl, window.location.href).href, {
      show: item.viewMode === "mesh",
    });
  } else {
    item.viewMode = "splat";
    viewer.showRepresentation("splat");
  }

  renderHistoryRail();
  syncDockForItem(item);
}

// ---- Samples Rendering ----
function createSampleCard(sample, compact = false) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sample-card";
  btn.innerHTML = `
    <div class="sample-img-wrap">
      <img src="${sample.url}" alt="${sample.title}" loading="lazy" />
    </div>
    <div class="sample-meta">
      <div class="sample-title">${sample.title}</div>
      ${compact ? "" : `<div class="sample-sub">${sample.subtitle || ""}</div>`}
    </div>
  `;
  btn.addEventListener("click", () => {
    closeAllPopovers();
    runSample(sample);
  });
  return btn;
}

async function loadSamples() {
  try {
    const res = await fetch("./api/samples");
    const data = await res.json();
    state.samples = data.samples || [];
    if (state.samples.length === 0) {
      emptySamplesBlock.classList.add("hidden");
      popoverSamplesWrap.style.display = "none";
      return;
    }
    emptySamplesBlock.classList.remove("hidden");
    popoverSamplesWrap.style.display = "";
    emptySamplesGrid.replaceChildren(...state.samples.map((s) => createSampleCard(s, false)));
    popoverSamplesGrid.replaceChildren(...state.samples.map((s) => createSampleCard(s, true)));
  } catch (err) {
    console.warn("Could not load studio samples:", err);
    emptySamplesBlock.classList.add("hidden");
  }
}

async function runSample(sample) {
  if (state.busy) return;
  try {
    const res = await fetch(sample.url);
    const blob = await res.blob();
    const ext = sample.url.split(".").pop() || "jpg";
    const file = new File([blob], `${sample.id}.${ext}`, { type: blob.type || "image/jpeg" });
    await handleImageFile(file, sample.title);
  } catch (err) {
    console.error("Failed to load sample:", err);
  }
}

// ---- Core Inference Pipeline ----
async function preprocessFile(file) {
  showStatus(
    optRemoveBg.checked ? "Isolating subject…" : "Preparing image…",
    16,
    { startTimer: true }
  );

  const formData = new FormData();
  formData.append("image", file);
  formData.append("crop", optCrop.checked ? "true" : "false");
  formData.append("remove_bg", optRemoveBg.checked ? "true" : "false");
  formData.append("keep_optical_axis", "true");
  formData.append("alpha_power", "1.0");
  formData.append("alpha_sharpness", "1.0");
  formData.append("decontaminate", optDecontaminate.checked ? "true" : "false");
  formData.append("rotation_mask_fusion", "min");

  const res = await fetch("./preprocess", { method: "POST", body: formData });
  if (!res.ok) throw new Error(`Preprocess failed (${res.status})`);
  return await res.json();
}

async function runGeneration(preprocessId, item) {
  const quality = state.quality;
  let m = state.models[quality];
  if (!m?.model_id) {
    showStatus(
      quality === "high" ? "Loading Teacher model…" : "Loading Fast model…",
      18,
      { startTimer: true }
    );
    m = await ensureQualityReady(quality);
  }
  const mid = m.model_id;
  const steps = parseInt(optSteps.value, 10) || m.default_sampling_steps;
  item.quality = quality;
  item.modelId = mid;

  const formData = new FormData();
  formData.append("preprocess_id", preprocessId);
  formData.append("sampling_steps_by_model", JSON.stringify({ [mid]: steps }));
  formData.append("cfg_scale_by_model", JSON.stringify({ [mid]: m.default_cfg_scale }));
  formData.append("compress_spz", state.firstSplatFormat === "spz" ? "true" : "false");
  formData.append("inference_mode_by_model", JSON.stringify({ [mid]: m.default_inference_mode }));
  formData.append(
    "ode_sampling_method_by_model",
    JSON.stringify({ [mid]: m.default_ode_sampling_method })
  );
  formData.append("model_ids", mid);

  showStatus("Synthesizing 3D latents…", 42);

  const res = await fetch("./generate-stream", { method: "POST", body: formData });
  if (!res.ok) throw new Error(`Generation failed (${res.status})`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  const stepLabels = {
    preprocess: ["Encoding visual features…", 32],
    sampling: ["Synthesizing 3D latents…", 58],
    decoding: ["Decoding 3D Gaussians…", 82],
    saving: ["Finalizing 3D stage…", 94],
    compressing: ["Compressing SPZ…", 97],
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = JSON.parse(line.slice(6));

      if (data.type === "error") {
        throw new Error(data.message || "Generation error");
      } else if (data.type === "progress") {
        const info = stepLabels[data.step];
        if (info) {
          showStatus(info[0], data.progress === 100 ? Math.min(98, info[1] + 8) : info[1]);
        }
      } else if (data.type === "complete") {
        completed = true;
        item.resultId = data.result_id || null;
        item.totalTime = data.total_time || 0;
        item.plyUrl = data.ply_url || null;
        item.plyFilename = data.ply_filename || null;
        item.plySize = data.ply_size || null;
        item.spzUrl = data.spz_url || null;
        item.spzFilename = data.spz_filename || null;
        item.spzSize = data.spz_size || null;
        item.splatUrl = data.has_spz ? data.spz_url : data.ply_url;
        item.glbUrl = null;
        item.glbFilename = null;
        item.glbSize = null;
        item.viewMode = "splat";

        viewer.clearMesh();
        viewer.loadSplatFromUrl(new URL(item.splatUrl, window.location.href).href, {
          resetCamera: state.history.length === 1,
        });
        syncDockForItem(item);
        finishStatus("3D Ready", item.totalTime);
      } else if (data.type === "ply_ready") {
        item.plyUrl = data.ply_url;
        item.plyFilename = data.ply_filename;
        item.plySize = data.ply_size;
        syncDockForItem(item);
      }
    }
  }

  if (!completed) {
    throw new Error("Stream ended before completion");
  }
}

async function handleImageFile(file, label = null) {
  if (state.busy) return;
  closeAllPopovers();
  emptyState.classList.add("hidden");

  const originalUrl = URL.createObjectURL(file);
  setBusy(true);

  try {
    const pre = await preprocessFile(file);
    const cutoutDataUrl = `data:image/png;base64,${pre.image_base64}`;
    const envBase64 = pre.environment_base64 || null;

    const item = {
      id: `obj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: label || file.name.replace(/\.[^.]+$/, ""),
      file,
      originalUrl,
      cutoutDataUrl,
      preprocessId: pre.preprocess_id,
      envBase64,
      resultId: null,
      splatUrl: null,
      plyUrl: null,
      plyFilename: null,
      plySize: null,
      spzUrl: null,
      spzFilename: null,
      spzSize: null,
      glbUrl: null,
      glbFilename: null,
      glbSize: null,
      totalTime: null,
      viewMode: "splat",
    };

    state.currentFile = file;
    state.currentOriginalUrl = originalUrl;
    state.currentPreprocessId = pre.preprocess_id;
    state.currentCutoutDataUrl = cutoutDataUrl;
    state.currentEnvBase64 = envBase64;
    viewer.setEnvironmentPhoto(envBase64);

    // Prepend to history
    state.history.unshift(item);
    if (state.history.length > 10) state.history.pop();
    state.activeId = item.id;
    renderHistoryRail();
    syncDockForItem(item);

    await runGeneration(pre.preprocess_id, item);
  } catch (err) {
    console.error(err);
    hideStatusImmediate();
    showStatus(`Error: ${err.message}`, 100);
    setTimeout(() => hideStatusImmediate(), 4000);
    if (state.history.length === 0) emptyState.classList.remove("hidden");
  } finally {
    setBusy(false);
    syncDockForItem(getActiveItem());
  }
}

async function handleRegenerate() {
  const item = getActiveItem();
  if (!item || state.busy) return;
  setBusy(true);

  try {
    let preprocessId = item.preprocessId;
    // If the user changed background/crop settings and we still have the source file, re-preprocess cleanly
    if (item.file && item._settingsDirty) {
      const pre = await preprocessFile(item.file);
      preprocessId = pre.preprocess_id;
      item.preprocessId = preprocessId;
      item.cutoutDataUrl = `data:image/png;base64,${pre.image_base64}`;
      item.envBase64 = pre.environment_base64 || null;
      item._settingsDirty = false;
      viewer.setEnvironmentPhoto(item.envBase64);
      renderHistoryRail();
      syncDockForItem(item);
    } else {
      showStatus("Re-synthesizing 3D…", 28, { startTimer: true });
    }
    await runGeneration(preprocessId, item);
  } catch (err) {
    console.error(err);
    showStatus(`Error: ${err.message}`, 100);
    setTimeout(() => hideStatusImmediate(), 3800);
  } finally {
    setBusy(false);
    syncDockForItem(getActiveItem());
  }
}

async function decodeSdfMeshForActive({ downloadAfter = false } = {}) {
  const item = getActiveItem();
  if (!item || !item.resultId || !state.model || state.busy) return;

  if (item.glbUrl) {
    item.viewMode = "mesh";
    viewer.showRepresentation("mesh");
    syncDockForItem(item);
    if (downloadAfter) triggerDownload(item.glbUrl, item.glbFilename || "flito_mesh.glb");
    return;
  }

  setBusy(true);
  showStatus("Decoding SDF Mesh…", 20, { startTimer: true });

  try {
    const formData = new FormData();
    formData.append("result_id", item.resultId);
    formData.append("model_id", item.modelId || state.model.model_id);
    formData.append("colour", "gaussians");

    const res = await fetch("./decode-sdf-mesh-stream", { method: "POST", body: formData });
    if (!res.ok) throw new Error(`Mesh decode failed (${res.status})`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const meshSteps = {
      cells: ["Predicting surface cells…", 22],
      network: ["Evaluating SDF volume…", 48],
      flexicubes: ["Extracting FlexiCubes mesh…", 72],
      gaussians: ["Sampling surface Gaussians…", 84],
      colours: ["Transferring surface color…", 92],
      glb: ["Packaging GLB mesh…", 97],
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = JSON.parse(line.slice(6));
        if (data.type === "error") {
          throw new Error(data.message || "Mesh decode error");
        } else if (data.type === "progress") {
          const info = meshSteps[data.step];
          if (info) showStatus(info[0], info[1]);
        } else if (data.type === "complete") {
          item.glbUrl = data.glb_url;
          item.glbFilename = data.glb_filename;
          item.glbSize = data.glb_size;
          item.viewMode = "mesh";

          await viewer.loadMeshFromUrl(new URL(item.glbUrl, window.location.href).href, {
            show: true,
          });
          finishStatus("SDF Mesh Ready", data.total_time || null);
          if (downloadAfter) triggerDownload(item.glbUrl, item.glbFilename || "flito_mesh.glb");
        }
      }
    }
  } catch (err) {
    console.error(err);
    showStatus(`Mesh Error: ${err.message}`, 100);
    setTimeout(() => hideStatusImmediate(), 4000);
  } finally {
    setBusy(false);
    syncDockForItem(getActiveItem());
  }
}

async function handleLocalAssetFile(file) {
  const lower = file.name.toLowerCase();
  closeAllPopovers();
  emptyState.classList.add("hidden");

  if (lower.endsWith(".ply") || lower.endsWith(".spz")) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    viewer.loadSplatFromBytes(bytes, file.name);
    finishStatus(`Loaded ${file.name}`, 0);
  } else if (lower.endsWith(".glb")) {
    const url = URL.createObjectURL(file);
    await viewer.loadMeshFromUrl(url, { show: true });
    finishStatus(`Loaded ${file.name}`, 0);
  }
}

function dispatchFile(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".ply") || lower.endsWith(".spz") || lower.endsWith(".glb")) {
    handleLocalAssetFile(file);
  } else if (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(lower)) {
    handleImageFile(file);
  }
}

// ---- Boot & Model Discovery ----
function restoreLibraryItem(raw) {
  return {
    id: raw.id,
    label: raw.label,
    originalUrl: raw.originalUrl,
    cutoutDataUrl: raw.cutoutUrl || raw.originalUrl,
    preprocessId: null,
    envBase64: null,
    resultId: raw.id,
    modelId: raw.modelId || null,
    quality: raw.quality || "fast",
    splatUrl: raw.splatUrl,
    plyUrl: raw.plyUrl,
    plyFilename: raw.plyFilename,
    plySize: raw.plySize,
    spzUrl: raw.spzUrl || null,
    spzFilename: raw.spzFilename || null,
    spzSize: raw.spzSize || null,
    glbUrl: raw.glbUrl || null,
    glbFilename: raw.glbFilename || null,
    glbSize: raw.glbSize || null,
    totalTime: null,
    viewMode: "splat",
  };
}

async function loadLibrary() {
  try {
    const res = await fetch("./api/library");
    if (!res.ok) return;
    const data = await res.json();
    const items = (data.items || []).map(restoreLibraryItem);
    if (items.length === 0) return;
    state.history = items;
    state.activeId = items[0].id;
    renderHistoryRail();
    await selectHistoryItem(items[0].id);
  } catch (err) {
    console.error("Failed to restore library:", err);
  }
}

async function initServer() {
  try {
    const res = await fetch("./models");
    const data = await res.json();
    const models = data.models || [];
    if (models.length === 0) {
      modelBadgeText.textContent = "Starting engine…";
      setTimeout(initServer, 2000);
      return;
    }
    const primary = models[0];
    state.models = {};
    for (const m of models) {
      const q = qualityOfModel(m);
      if (!state.models[q]) state.models[q] = m;
    }
    if (!state.models.fast) state.models.fast = primary;
    state.firstSplatFormat = data.first_splat_format || "ply";
    setQuality("fast");
    state.model = state.models.fast || primary;
    state.sdfAvailable = Boolean(data.sdf_mesh && state.model.sdf_mesh?.decoder_id);
    statusDot.classList.add("ready");
    syncQualityUI();

    if (!data.sdf_mesh) {
      modeMeshBtn.style.display = "none";
    }
    if (state.history.length === 0) {
      await loadLibrary();
    }
  } catch (err) {
    console.error("Failed to fetch /models:", err);
    modelBadgeText.textContent = "Reconnecting…";
    setTimeout(initServer, 2500);
  }
}

// ---- Event Wiring ----
setTheme(state.theme);
setTurntable(state.turntable);

turntableBtn.addEventListener("click", () => setTurntable(!state.turntable));
resetCamBtn.addEventListener("click", () => viewer.resetCamera());
themeBtn.addEventListener("click", () => setTheme(state.theme === "dark" ? "light" : "dark"));
zenBtn.addEventListener("click", () => setZen(!state.zen));
zenExitBtn.addEventListener("click", () => setZen(false));

fullscreenBtn.addEventListener("click", () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
});

emptyUploadBtn.addEventListener("click", () => fileInput.click());
popoverUploadBtn.addEventListener("click", () => {
  closeAllPopovers();
  fileInput.click();
});
addNewBtn.addEventListener("click", () => togglePopover(inputPopover));

fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (file) dispatchFile(file);
});

inputChip.addEventListener("click", () => togglePopover(inputPopover));
settingsBtn.addEventListener("click", () => togglePopover(settingsPopover));
exportBtn.addEventListener("click", () => togglePopover(exportPopover));

refOriginalBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  openLightbox(refOriginalImg.currentSrc || refOriginalImg.src, "Original");
});
refCutoutBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  openLightbox(refCutoutImg.currentSrc || refCutoutImg.src, "Cutout");
});
lightboxCloseBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  closeLightbox();
});
imageLightbox.addEventListener("click", (e) => {
  if (e.target === imageLightbox || e.target === lightboxCaption) closeLightbox();
});

// Click outside closes popovers
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest("#imageLightbox")) return;
  if (!e.target.closest(".dock-anchor") && !e.target.closest("#addNewBtn")) {
    closeAllPopovers();
  }
});

// Representation switcher
modeSplatBtn.addEventListener("click", () => {
  const item = getActiveItem();
  if (!item) return;
  item.viewMode = "splat";
  viewer.showRepresentation("splat");
  syncDockForItem(item);
});

modeMeshBtn.addEventListener("click", () => {
  decodeSdfMeshForActive({ downloadAfter: false });
});

meshShadeSelect.addEventListener("change", () => {
  viewer.setMeshMode(meshShadeSelect.value);
  meshLightWrap.classList.toggle("hidden", meshShadeSelect.value !== "pbr");
});

meshLightSelect.addEventListener("change", () => {
  viewer.setLightPreset(meshLightSelect.value);
});

regenBtn.addEventListener("click", () => handleRegenerate());

emptyQualityFastBtn?.addEventListener("click", () => setQuality("fast"));
emptyQualityHighBtn?.addEventListener("click", () => setQuality("high"));
qualityFastBtn?.addEventListener("click", () => setQuality("fast"));
qualityHighBtn?.addEventListener("click", () => setQuality("high"));

[optRemoveBg, optCrop, optDecontaminate].forEach((el) => {
  el.addEventListener("change", () => {
    const item = getActiveItem();
    if (item) item._settingsDirty = true;
  });
});

optSteps.addEventListener("input", () => {
  optStepsVal.textContent = optSteps.value;
});

// Export actions
dlPlyBtn.addEventListener("click", () => {
  const item = getActiveItem();
  if (!item?.plyUrl) return;
  closeAllPopovers();
  triggerDownload(item.plyUrl, item.plyFilename || `${item.label || "flito"}.ply`);
});

dlSpzBtn.addEventListener("click", async () => {
  const item = getActiveItem();
  if (!item) return;
  closeAllPopovers();

  if (item.spzUrl) {
    triggerDownload(item.spzUrl, item.spzFilename || `${item.label || "flito"}.spz`);
    return;
  }
  if (!item.plyFilename) return;

  showStatus("Compressing SPZ…", 65, { startTimer: true });
  try {
    const formData = new FormData();
    formData.append("ply_filename", item.plyFilename);
    const res = await fetch("./compress-spz", { method: "POST", body: formData });
    if (!res.ok) throw new Error(`SPZ compression failed (${res.status})`);
    const data = await res.json();
    item.spzUrl = data.spz_url;
    item.spzFilename = data.spz_filename;
    item.spzSize = data.spz_size;
    syncDockForItem(item);
    finishStatus(`SPZ Ready (${data.spz_size})`, data.time || null);
    triggerDownload(item.spzUrl, item.spzFilename);
  } catch (err) {
    console.error(err);
    showStatus(`SPZ Error: ${err.message}`, 100);
    setTimeout(() => hideStatusImmediate(), 3500);
  }
});

dlGlbBtn.addEventListener("click", () => {
  closeAllPopovers();
  decodeSdfMeshForActive({ downloadAfter: true });
});

// Global Drag & Drop
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth += 1;
  dropOverlay.classList.add("active");
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
});

window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove("active");
});

window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove("active");
  const file = e.dataTransfer?.files?.[0];
  if (file) dispatchFile(file);
});

// Global Clipboard Paste (Cmd+V / Ctrl+V)
window.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const entry of items) {
    if (entry.type.startsWith("image/")) {
      const file = entry.getAsFile();
      if (file) {
        handleImageFile(file, "Clipboard Image");
        break;
      }
    }
  }
});

// Keyboard Shortcuts
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") {
    return;
  }
  if (e.key === "Escape") {
    if (imageLightbox.classList.contains("open")) closeLightbox();
    else if (state.zen) setZen(false);
    else closeAllPopovers();
  } else if (e.key === "h" || e.key === "H") {
    setZen(!state.zen);
  } else if (e.key === "r" || e.key === "R") {
    viewer.resetCamera();
  } else if (e.key === "f" || e.key === "F") {
    fullscreenBtn.click();
  } else if (e.code === "Space") {
    e.preventDefault();
    setTurntable(!state.turntable);
  }
});

// Boot
initServer();
loadSamples();

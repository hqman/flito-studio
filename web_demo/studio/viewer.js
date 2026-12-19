import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SplatMesh } from "@sparkjsdev/spark";
import { LightingEditor } from "../static/lighting.js";
import { makeFixedLights, prepareMesh, applyMeshMode } from "../static/mesh_view.js";

const LITO_TO_THREE = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI / 2
);

const DARK_BG = new THREE.Color(0x090a0d);
const LIGHT_BG = new THREE.Color(0xf1f1ef);

function disposeObject(object) {
  if (!object) return;
  object.traverse((m) => {
    if (!m.isMesh) return;
    if (m.geometry) m.geometry.dispose();
    const mats = new Set([m.userData.orig, ...Object.values(m.userData.modes || {})]);
    mats.forEach((mat) => mat && mat.dispose());
  });
}

export class StudioViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.theme = "dark";
    this.themeBg = DARK_BG.clone();
    this.scene.background = this.themeBg;

    this.fixedLights = makeFixedLights();
    this.fixedLights.forEach((l) => {
      l.visible = false;
      this.scene.add(l);
    });

    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.05, 1000);
    this.camera.position.set(2.75, 0.3, 0.0);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.enablePan = true;
    this.controls.minDistance = 0.65;
    this.controls.maxDistance = 8.0;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 1.25;
    this.controls.target.set(0, 0, 0);
    this.controls.saveState();

    // Pause turntable gently when user interacts, keep user's toggle intact
    this._userInteracting = false;
    this.controls.addEventListener("start", () => {
      this._userInteracting = true;
    });
    this.controls.addEventListener("end", () => {
      this._userInteracting = false;
    });

    // Headless LightingEditor for studio PMREM environment & photo-based IBL
    const envCanvas = document.createElement("canvas");
    this.lighting = new LightingEditor({ canvas: envCanvas });
    this.lighting.preset("studio");
    this.lighting.update();

    this.gltfLoader = new GLTFLoader();
    this.currentSplat = null;
    this.currentMesh = null;
    this.displayed = "splat"; // "splat" | "mesh"
    this.meshMode = "pbr";
    this.lightPreset = "studio";
    this.whiteBalance = new THREE.Vector3(1, 1, 1);
    this.paused = false;
    this._meshLoadToken = 0;

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);

    this._animate = () => {
      requestAnimationFrame(this._animate);
      if (this.paused) return;

      this.lighting.update();
      this._prepareFrame();
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this._animate();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  setTheme(theme) {
    this.theme = theme === "light" ? "light" : "dark";
    this.themeBg = (this.theme === "light" ? LIGHT_BG : DARK_BG).clone();
    this.scene.background = this.themeBg;
  }

  setTurntable(enabled) {
    this.controls.autoRotate = Boolean(enabled);
  }

  resetCamera() {
    this.controls.reset();
  }

  setEnvironmentPhoto(base64) {
    if (!base64) {
      this.lighting.setPhoto(null);
      if (this.lightPreset === "photo") this.setLightPreset("studio");
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      this.lighting.setPhoto(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.src = "data:image/png;base64," + base64;
  }

  setMeshMode(mode) {
    this.meshMode = mode;
    if (this.currentMesh) {
      applyMeshMode(this.currentMesh, mode);
    }
  }

  setLightPreset(presetName) {
    this.lightPreset = presetName;
    if (presetName === "photo" && !this.lighting.hasPhoto) {
      this.lighting.preset("studio");
      return;
    }
    this.lighting.preset(presetName);
  }

  clearMesh() {
    this._meshLoadToken += 1;
    if (this.currentMesh) {
      this.scene.remove(this.currentMesh);
      disposeObject(this.currentMesh);
      this.currentMesh = null;
    }
    if (this.displayed === "mesh") {
      this.showRepresentation("splat");
    }
  }

  clearSplat() {
    if (this.currentSplat) {
      this.scene.remove(this.currentSplat);
      this.currentSplat = null;
    }
  }

  showRepresentation(kind) {
    if (kind === "mesh" && this.currentMesh) {
      this.displayed = "mesh";
    } else {
      this.displayed = "splat";
    }
    if (this.currentSplat) this.currentSplat.visible = this.displayed === "splat";
    if (this.currentMesh) this.currentMesh.visible = this.displayed === "mesh";
  }

  loadSplatFromUrl(url, { resetCamera = false } = {}) {
    this.clearSplat();
    const splat = new SplatMesh({ url });
    splat.rotation.x = -Math.PI / 2;
    this.currentSplat = splat;
    this.scene.add(splat);
    this.showRepresentation("splat");
    if (resetCamera) this.resetCamera();
  }

  loadSplatFromBytes(fileBytes, fileName) {
    this.clearSplat();
    this.clearMesh();
    const splat = new SplatMesh({ fileBytes, fileName });
    splat.rotation.x = -Math.PI / 2;
    this.currentSplat = splat;
    this.scene.add(splat);
    this.showRepresentation("splat");
    this.resetCamera();
  }

  async loadMeshFromUrl(url, { show = true } = {}) {
    const token = ++this._meshLoadToken;
    const gltf = await this.gltfLoader.loadAsync(url);
    if (token !== this._meshLoadToken) return false;

    if (this.currentMesh) {
      this.scene.remove(this.currentMesh);
      disposeObject(this.currentMesh);
    }

    const object = gltf.scene;
    prepareMesh(object);
    object.quaternion.premultiply(LITO_TO_THREE);
    applyMeshMode(object, this.meshMode);
    this.currentMesh = object;
    this.scene.add(object);

    if (show) {
      this.showRepresentation("mesh");
    } else {
      object.visible = false;
    }
    return true;
  }

  _prepareFrame() {
    const showingMesh = this.displayed === "mesh" && this.currentMesh !== null;
    const isPbr = showingMesh && this.meshMode === "pbr";

    this.renderer.toneMapping = isPbr ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = isPbr ? 1.05 : 1.0;

    const env = isPbr ? this.lighting.environmentFor(this.renderer) : null;
    this.scene.environment = env;
    this.scene.background = this.themeBg;

    this.fixedLights.forEach((l) => {
      l.visible = showingMesh && !isPbr;
    });

    if (isPbr && this.currentMesh) {
      this.currentMesh.traverse((o) => {
        if (o.isMesh && o.material?.userData?.whiteBalance) {
          o.material.userData.whiteBalance.value.copy(this.whiteBalance);
        }
      });
    }
  }
}

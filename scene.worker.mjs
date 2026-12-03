import { initialNoise } from "./seed-noise.mjs";
import { readModel } from "./model-download.mjs";
import { MODES, SCENE_CLASSES } from "./photo-settings.mjs";

const side = 60;
const channels = 12;
const size = 120;
const directory = new URL("./model/scenes/", import.meta.url);
let prepared;

async function loadWeights(asset, onProgress) {
  const downloaded = await fetch(new URL(asset.model, directory));
  if (!downloaded.ok) throw new Error("Die Szenenmodell-Datei fehlt.");
  const model = await readModel(downloaded, asset.bytes, onProgress);
  if (self.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", model));
    const hash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
    if (hash !== asset.sha256) throw new Error("Die Prüfsumme des Szenenmodells stimmt nicht.");
  }
  return model;
}

async function prepare() {
  self.postMessage({ status: "Szenenmodell wird geladen …" });
  const response = await fetch(new URL("manifest.json", directory), { cache: "no-cache" });
  if (!response.ok) throw new Error("Das Szenenmodell fehlt. Wähle für Katze oder Hund den Porträtmodus oder exportiere ein Szenenmodell.");
  const manifest = await response.json();
  const schedule = manifest.alphasCumprod;
  const draft = manifest.draft;
  if (manifest.version !== 1 || manifest.resolution !== size || manifest.channels !== channels ||
      manifest.side !== side || manifest.classes?.join(",") !== SCENE_CLASSES.join(",") ||
      !/^denoiser-[a-f0-9]{16}\.onnx$/.test(manifest.model) || !Array.isArray(schedule) || schedule.length !== 100 ||
      !schedule.every((alpha, index) => Number.isFinite(alpha) && alpha > 0 && alpha < (schedule[index - 1] ?? 1)) ||
      !Object.entries(MODES).every(([mode, steps]) => manifest.modes?.[mode] === steps) ||
      (draft && (!/^draft-[a-f0-9]{16}\.onnx$/.test(draft.model) || draft.latent !== 96 ||
        !Number.isInteger(draft.start) || draft.start < 1 || draft.start > 99))) {
    throw new Error("Das Szenenmodell passt nicht zu dieser Version des Fotostudios.");
  }
  const received = [0, 0];
  const total = manifest.bytes + (draft?.bytes ?? 0);
  const update = index => bytes => {
    received[index] = bytes;
    self.postMessage({ progress: 5 + 40 * (received[0] + received[1]) / total, status: `Modelle werden geladen · ${Math.floor((received[0] + received[1]) * 100 / total)} %` });
  };
  const [model, draftModel] = await Promise.all([loadWeights(manifest, update(0)), draft && loadWeights(draft, update(1))]);
  const ort = await import("./vendor/ort.webgpu.min.mjs");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
  ort.env.wasm.initTimeout = 20000;
  const state = { ort, manifest, model, draftModel };
  if (navigator.gpu) {
    try {
      await setupBackend(state, "webgpu");
      return state;
    } catch {
      self.postMessage({ status: "WebAssembly wird geladen …" });
    }
  }
  await setupBackend(state, "wasm");
  return state;
}

async function setupBackend(state, backend) {
  await state.session?.release();
  await state.draftSession?.release();
  state.session = undefined;
  state.draftSession = undefined;
  const options = { executionProviders: [backend] };
  state.session = await state.ort.InferenceSession.create(state.model, options);
  if (state.draftModel) state.draftSession = await state.ort.InferenceSession.create(state.draftModel, options);
  state.backend = backend;
}

async function infer(state, runner, inputs) {
  try {
    return await state[runner].run(inputs);
  } catch (error) {
    if (state.backend !== "webgpu") throw error;
    await setupBackend(state, "wasm");
    return state[runner].run(inputs);
  }
}

async function generate({ seed, subject, mode }) {
  prepared ??= await prepare();
  const { ort, manifest } = prepared;
  const count = side * side * channels;
  const steps = MODES[mode];
  const index = manifest.classes.indexOf(subject);
  if (!steps || index < 0) throw new Error("Motiv oder Qualitätsstufe unbekannt.");
  const labels = new Float32Array(manifest.classes.length);
  labels[index] = 1;
  const condition = new ort.Tensor("float32", labels, [1, labels.length]);
  let latent = initialNoise(seed, count);
  const alphaAt = position => {
    const schedule = manifest.alphasCumprod;
    const lo = Math.floor(position), hi = Math.ceil(position);
    return schedule[lo] + (schedule[hi] - schedule[lo]) * (position - lo);
  };
  const start = manifest.draft?.start ?? 99;
  const positions = Array.from({ length: steps }, (_, i) => {
    const position = start * (steps - i - 1) / (steps - 1);
    return manifest.draft ? position : Math.round(position);
  });
  // phase: draft
  if (manifest.draft) {
    self.postMessage({ phase: "draft", progress: 50, status: "Motiv wird aufgebaut …" });
    const width = manifest.draft.latent;
    const result = await infer(prepared, "draftSession", {
      noise: new ort.Tensor("float32", latent.slice(0, width), [1, width]),
      subject: condition,
    });
    const rgb = result.rgb.data;
    const frame = new Uint8ClampedArray(size * size * 4);
    for (let pixel = 0; pixel < size * size; pixel++) {
      for (let color = 0; color < 3; color++) {
        frame[4 * pixel + color] = Math.round((rgb[color * size * size + pixel] + 1) * 127.5);
      }
      frame[4 * pixel + 3] = 255;
    }
    self.postMessage({ frame: true, pixels: frame, label: "Erster Entwurf" }, [frame.buffer]);
    await new Promise(resolve => setTimeout(resolve, 550));
    const seeded = new Float32Array(count);
    const alpha = alphaAt(start), a = Math.sqrt(alpha), b = Math.sqrt(1 - alpha);
    for (let c = 0; c < channels; c++) {
      const color = c >> 2, offset = c % 4;
      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const dst = c * side * side + y * side + x;
          const src = color * size * size + (y * 2 + (offset >> 1)) * size + x * 2 + offset % 2;
          seeded[dst] = a * rgb[src] + b * latent[(dst + width) % count];
        }
      }
    }
    latent = seeded;
  }
  // end phase
  // phase: refine
  for (let i = 0; i < steps; i++) {
    self.postMessage({ phase: "refine", status: `Bild wird berechnet · ${i + 1}/${steps}` });
    const inputs = {
      latent: new ort.Tensor("float32", latent, [1, channels, side, side]),
      time: new ort.Tensor("float32", Float32Array.of(positions[i] / 99), [1, 1]),
      subject: condition,
    };
    const output = await infer(prepared, "session", inputs);
    const velocity = output.velocity.data;
    if (velocity.length !== count) throw new Error("Unerwartete Ausgabegrösse des Szenenmodells.");
    const alpha = alphaAt(positions[i]);
    const previous = i + 1 === steps ? 1 : alphaAt(positions[i + 1]);
    const a = Math.sqrt(alpha), b = Math.sqrt(1 - alpha);
    const c = Math.sqrt(previous), d = Math.sqrt(1 - previous);
    const next = new Float32Array(count);
    for (let j = 0; j < count; j++) {
      const clean = Math.min(1, Math.max(-1, a * latent[j] - b * velocity[j]));
      next[j] = c * clean + d * (b * latent[j] + a * velocity[j]);
    }
    latent = next;
    {
      const frame = new Uint8ClampedArray(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const pixel = y * size + x;
          const source = (y >> 1) * side + (x >> 1);
          const offset = (y % 2) * 2 + x % 2;
          for (let color = 0; color < 3; color++) {
            frame[4 * pixel + color] = Math.round((latent[(color * 4 + offset) * side * side + source] + 1) * 127.5);
          }
          frame[4 * pixel + 3] = 255;
        }
      }
      self.postMessage({ frame: true, progress: 55 + 44 * (i + 1) / steps, pixels: frame, progressStep: i + 1, label: `Schritt ${i + 1} / ${steps}` }, [frame.buffer]);
      await new Promise(resolve => setTimeout(resolve, Math.max(100, 2000 / steps)));
    }
  }
  // end phase
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const j = 4 * (y * size + x);
      const source = (y >> 1) * side + (x >> 1);
      const offset = (y % 2) * 2 + x % 2;
      for (let color = 0; color < 3; color++) {
        pixels[j + color] = Math.round((latent[(color * 4 + offset) * side * side + source] + 1) * 127.5);
      }
      pixels[j + 3] = 255;
    }
  }
  self.postMessage({ pixels, steps, backend: prepared.backend, step: manifest.step }, [pixels.buffer]);
}

self.onmessage = async ({ data }) => {
  try {
    await generate(data);
  } catch (error) {
    prepared = undefined;
    self.postMessage({ error: error.message });
  }
};

import {
  CLASSES, MODEL_RESOLUTION, PIXEL_COUNT, ddimStep, ddimTimesteps, initialNoise,
  toGrayscale, validateManifest,
} from "./sampler.mjs";

const manifestUrl = new URL("./model/manifest.json", import.meta.url);
let runtime;
let session;
let backend;
let weights;
let active = false;

function progress(stage, details = {}) {
  self.postMessage({ type: "progress", stage, ...details });
}

class GenerationError extends Error {}

async function downloadWeights(manifest) {
  progress("download", { loaded: 0, total: manifest.modelBytes ?? 0 });
  let response;
  try {
    response = await fetch(new URL(manifest.model, manifestUrl));
  } catch {
    throw new GenerationError("Die Modelldatei konnte nicht geladen werden.");
  }
  if (!response.ok) {
    throw new GenerationError(
      response.status === 404
        ? "Die Modelldatei fehlt. Lege denoiser.onnx in den Ordner model."
        : "Die Modelldatei konnte nicht geladen werden.",
    );
  }

  let bytes;
  try {
    const total = manifest.modelBytes ?? Number(response.headers.get("Content-Length"));
    if (response.body) {
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;
      let lastUpdate = performance.now();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        if (performance.now() - lastUpdate >= 80) {
          progress("download", { loaded, total });
          lastUpdate = performance.now();
        }
      }
      bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    progress("download", { loaded: bytes.length, total });
  } catch {
    throw new GenerationError("Die Modelldatei konnte nicht vollständig geladen werden.");
  }

  if (bytes.length === 0 || (manifest.modelBytes && bytes.length !== manifest.modelBytes)) {
    throw new GenerationError("Die Modelldatei ist unvollständig. Prüfe den statischen Build.");
  }
  if (manifest.modelSha256 && self.crypto?.subtle) {
    const digest = new Uint8Array(await self.crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== manifest.modelSha256.toLowerCase()) {
      throw new GenerationError("Die Modelldatei passt nicht zum Modellmanifest. Prüfe den statischen Build.");
    }
  }
  return bytes;
}

async function loadRuntime() {
  if (runtime) return;
  progress("runtime");
  try {
    runtime = await import("./vendor/ort.webgpu.min.mjs");
    runtime.env.wasm.numThreads = 1;
    runtime.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
    runtime.env.wasm.initTimeout = 20000;
  } catch {
    throw new GenerationError("Die Browser-Laufzeit konnte nicht geladen werden. Prüfe den Ordner vendor.");
  }
}

async function openSession(provider) {
  const opened = await runtime.InferenceSession.create(weights, { executionProviders: [provider] });
  if (!["x", "time", "label"].every((name) => opened.inputNames.includes(name)) ||
      !opened.outputNames.includes("epsilon")) {
    await opened.release();
    throw new GenerationError("Die Modelldatei passt nicht zum Skizzenstudio.");
  }
  session = opened;
  backend = provider;
}

async function useWasm() {
  try {
    await openSession("wasm");
    weights = undefined;
  } catch (error) {
    if (error instanceof GenerationError) throw error;
    throw new GenerationError(
      "Das Modell konnte mit WebAssembly nicht geöffnet werden. Prüfe die Modelldatei und die Browser-Laufzeit.",
    );
  }
}

async function setup(manifest) {
  if (session) return;
  const supportsGpu = typeof self.navigator?.gpu?.requestAdapter === "function";
  if (typeof WebAssembly !== "object") {
    throw new GenerationError("Dieser Browser unterstützt kein WebAssembly. Öffne das Studio in einem aktuellen Browser.");
  }
  weights = await downloadWeights(manifest);
  await loadRuntime();
  if (supportsGpu) {
    progress("prepare", { backend: "webgpu" });
    try {
      await openSession("webgpu");
      return;
    } catch {
      progress("fallback");
    }
  } else {
    progress("prepare", { backend: "wasm" });
  }
  await useWasm();
}

async function sample(manifest, subject, mode, seed) {
  const timesteps = ddimTimesteps(manifest.modes[mode]);
  const schedule = manifest.alphasCumprod;
  const label = new Float32Array(CLASSES.length);
  label[CLASSES.indexOf(subject)] = 1;
  const labelTensor = new runtime.Tensor("float32", label, [1, CLASSES.length]);
  let latent = initialNoise(seed);
  progress("sample", { step: 0, steps: timesteps.length, backend });

  try {
    for (const [index, timestep] of timesteps.entries()) {
      const x = new runtime.Tensor("float32", latent, [1, 1, MODEL_RESOLUTION, MODEL_RESOLUTION]);
      const time = new runtime.Tensor("float32", Float32Array.of(timestep / (schedule.length - 1)), [1, 1]);
      let output;
      try {
        ({ epsilon: output } = await session.run({ x, time, label: labelTensor }));
        const values = await output.getData();
        if (values.length !== PIXEL_COUNT || !values.every(Number.isFinite)) {
          throw new Error("Invalid denoiser output");
        }
        latent = ddimStep(latent, values, schedule[timestep], schedule[timesteps[index + 1]] ?? 1);
      } finally {
        x.dispose();
        time.dispose();
        output?.dispose();
      }
      progress("sample", { step: index + 1, steps: timesteps.length, backend });
    }
  } finally {
    labelTensor.dispose();
  }
  return toGrayscale(latent);
}

self.addEventListener("message", async ({ data }) => {
  if (data.type !== "generate" || active) return;
  active = true;
  const started = performance.now();
  try {
    const manifest = validateManifest(data.manifest);
    const { subject, mode, seed } = data;
    await setup(manifest);

    let pixels;
    try {
      pixels = await sample(manifest, subject, mode, seed);
    } catch (error) {
      if (backend !== "webgpu") throw error;
      progress("fallback");
      try {
        await session.release();
      } catch {
        // A lost GPU device can also prevent clean shutdown.
      }
      session = undefined;
      await useWasm();
      pixels = await sample(manifest, subject, mode, seed);
    }
    self.postMessage({
      type: "result", backend, pixels, elapsed: performance.now() - started,
    }, [pixels.buffer]);
  } catch (error) {
    const message = error instanceof GenerationError
      ? error.message
      : "Die Berechnung ist fehlgeschlagen. Prüfe die Modelldatei oder versuche es erneut.";
    self.postMessage({ type: "error", message });
  } finally {
    active = false;
  }
});

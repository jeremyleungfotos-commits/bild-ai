import { initialNoise } from "./seed-noise.mjs";
import { readModel } from "./model-download.mjs";

let prepared;

async function prepare(engine) {
  const modelName = engine === "portrait" ? "photo" : engine;
  const assets = new URL(`./model/${modelName}/`, import.meta.url);
  const expected = { cat: "cat,black-white", dog: "dog", sphynx: "sphynx", photo: "cat,dog", "cat-colors": "black,white,orange" };
  const response = await fetch(new URL("manifest.json", assets), { cache: "no-cache" });
  if (!response.ok) throw new Error("Das Fotomodell fehlt. Exportiere zuerst einen trainierten Checkpoint gemäss README.");
  const manifest = await response.json();
  if (manifest.version !== 1 || manifest.resolution !== 120 || manifest.latent !== 96 ||
      manifest.classes?.join(",") !== expected[modelName] ||
      !/^generator-[0-9a-f]{16}\.onnx$/.test(manifest.model)) {
    throw new Error("Das Modellmanifest passt nicht zum Fotostudio.");
  }
  const modelResponse = await fetch(new URL(manifest.model, assets));
  if (!modelResponse.ok) throw new Error("Die Fotomodell-Datei fehlt.");
  const model = await readModel(modelResponse, manifest.bytes, bytes => {
    self.postMessage({ progress: 5 + 40 * bytes / manifest.bytes, status: `Modell wird geladen · ${Math.floor(bytes * 100 / manifest.bytes)} %` });
  });
  if (self.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", model));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== manifest.sha256) throw new Error("Die Fotomodell-Datei passt nicht zum Manifest.");
  }
  const ort = await import("./vendor/ort.webgpu.min.mjs");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
  ort.env.wasm.initTimeout = 20000;
  let backend = "wasm";
  let session;
  if (navigator.gpu) {
    try {
      session = await ort.InferenceSession.create(model, { executionProviders: ["webgpu"] });
      backend = "webgpu";
    } catch {
      self.postMessage({ status: "WebAssembly wird geladen …" });
    }
  }
  session ??= await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  return { ort, session, backend, model, step: manifest.step };
}

const size = 120;
const count = size ** 2;

async function run(inputs) {
  try {
    return await prepared.session.run(inputs);
  } catch (error) {
    if (prepared.backend !== "webgpu") throw error;
    await prepared.session.release();
    prepared.session = await prepared.ort.InferenceSession.create(prepared.model, { executionProviders: ["wasm"] });
    prepared.backend = "wasm";
    return prepared.session.run(inputs);
  }
}

self.onmessage = async ({ data: { seed, subject, engine, coat } }) => {
  try {
    const specialist = engine === "cat";
    prepared ??= await prepare(engine);
    const { ort } = prepared;
    const bicolor = specialist && coat === "black-white";
    const useSecondClass = specialist ? bicolor : subject !== "cat";
    const condition = engine === "cat-colors"
      ? ["black", "white", "orange"].map(color => Number(coat === color))
      : (engine === "dog" || engine === "sphynx") ? [1] : useSecondClass ? [0, 1] : [1, 0];
    const label = new ort.Tensor("float32", Float32Array.from(condition), [1, condition.length]);
    // phase: candidate
    self.postMessage({ phase: "candidate", progress: 55, status: "Porträt wird berechnet …" });
    const noise = new ort.Tensor("float32", initialNoise(seed, 96), [1, 96]);
    const result = await run({ noise, subject: label });
    const rgb = result.rgb.data;
    // end phase
    if (rgb.length !== 3 * count) throw new Error("Das Modell liefert eine unerwartete Bildgrösse.");
    const pixels = new Uint8ClampedArray(count * 4);
    for (let index = 0; index < count; index++) {
      for (let channel = 0; channel < 3; channel++) {
        pixels[4 * index + channel] = Math.round((rgb[channel * count + index] + 1) * 127.5);
      }
      pixels[4 * index + 3] = 255;
    }
    self.postMessage({ pixels, backend: prepared.backend, step: prepared.step }, [pixels.buffer]);
  } catch (error) {
    prepared = undefined;
    self.postMessage({ error: error.message });
  }
};

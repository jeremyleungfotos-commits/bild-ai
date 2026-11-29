import { initialNoise as seededNoise } from "./seed-noise.mjs";

export const MODEL_RESOLUTION = 28;
export const PIXEL_COUNT = MODEL_RESOLUTION ** 2;
export const CLASSES = Object.freeze(["cat", "house", "tree"]);
export const MODES = Object.freeze({ fast: 8, detailed: 24 });
const TRAINING_STEPS = 100;

export function validateManifest(manifest) {
  const schedule = manifest?.alphasCumprod;
  if (
    manifest?.schemaVersion !== 1 ||
    manifest.model !== "denoiser.onnx" ||
    manifest.resolution !== MODEL_RESOLUTION ||
    !Array.isArray(manifest.classes) ||
    manifest.classes.length !== CLASSES.length ||
    !CLASSES.every((name, index) => name === manifest.classes[index]) ||
    !Object.entries(MODES).every(([mode, steps]) => manifest.modes?.[mode] === steps) ||
    !Array.isArray(schedule) ||
    schedule.length !== TRAINING_STEPS ||
    !schedule.every((alpha, index) =>
      Number.isFinite(alpha) && alpha > 0 && alpha < (schedule[index - 1] ?? 1)
    ) ||
    (manifest.modelBytes !== undefined &&
      (!Number.isSafeInteger(manifest.modelBytes) || manifest.modelBytes < 1)) ||
    (manifest.modelSha256 !== undefined &&
      (typeof manifest.modelSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(manifest.modelSha256)))
  ) {
    throw new Error("Invalid diffusion model manifest");
  }
  return manifest;
}

export function initialNoise(seed, count = PIXEL_COUNT) {
  return seededNoise(seed, count);
}

export function ddimTimesteps(steps) {
  return Array.from({ length: steps }, (_, index) =>
    Math.round((TRAINING_STEPS - 1) * (steps - 1 - index) / (steps - 1))
  );
}

export function ddimStep(latent, epsilon, alpha, previousAlpha) {
  const signal = Math.sqrt(alpha);
  const noise = Math.sqrt(1 - alpha);
  const previousSignal = Math.sqrt(previousAlpha);
  const previousNoise = Math.sqrt(1 - previousAlpha);
  const next = new Float32Array(latent.length);

  for (let index = 0; index < latent.length; index += 1) {
    const clean = Math.max(-1, Math.min(1, (latent[index] - noise * epsilon[index]) / signal));
    next[index] = previousSignal * clean + previousNoise * epsilon[index];
  }
  return next;
}

export function toGrayscale(latent) {
  return Uint8ClampedArray.from(latent, (pixel) => Math.round(127.5 * (1 - pixel)));
}

import { MODEL_RESOLUTION, MODES, validateManifest } from "./sampler.mjs";

const subjectNames = { cat: "Katze", house: "Haus", tree: "Baum" };
const backendNames = { webgpu: "WebGPU", wasm: "WebAssembly" };
const seconds = new Intl.NumberFormat("de-CH", { maximumFractionDigits: 1 });
const megabytes = new Intl.NumberFormat("de-CH", { maximumFractionDigits: 1 });
const form = document.querySelector("#generation-form");
const settingsFields = document.querySelector("#settings-fields");
const runtime = document.querySelector("#runtime");
const runtimeLabel = document.querySelector("#runtime-label");
const seedField = document.querySelector("#seed");
const generate = document.querySelector("#generate");
const cancel = document.querySelector("#cancel");
const progressBox = document.querySelector("#progress-box");
const progressLabel = document.querySelector("#progress-label");
const progressBar = document.querySelector("#progress");
const notice = document.querySelector("#notice");
const error = document.querySelector("#error");
const preview = document.querySelector("#preview");
const canvas = document.querySelector("#drawing");
const paperMessage = document.querySelector("#paper-message");
const resultDetails = document.querySelector("#result-details");
const exportSize = document.querySelector("#export-size");
const download = document.querySelector("#download");

let manifest;
let worker;
let job;
let result;

function setRuntime(state, text) {
  runtime.dataset.state = state;
  runtimeLabel.textContent = text;
}

function showError(text = "") {
  error.textContent = text;
  error.hidden = !text;
}

function showNotice(text = "") {
  notice.textContent = text;
  notice.hidden = !text;
}

function setBusy(busy) {
  const shouldFocusCancel = busy && form.contains(document.activeElement);
  const shouldRestoreFocus = !busy && document.activeElement === cancel;
  settingsFields.disabled = busy;
  generate.disabled = busy;
  cancel.hidden = !busy;
  generate.textContent = busy ? "Wird berechnet …" : "Skizze erzeugen";
  if (shouldFocusCancel) cancel.focus({ preventScroll: true });
  if (!busy) {
    progressBox.hidden = true;
    if (shouldRestoreFocus) generate.focus({ preventScroll: true });
  }
}

function setProgress(text, value, max = 1) {
  progressLabel.textContent = text;
  progressBar.max = max;
  if (value === undefined) {
    progressBar.removeAttribute("value");
  } else {
    progressBar.value = Math.min(value, max);
  }
  progressBox.hidden = false;
}

function updateProgress({ stage, loaded, total, backend, step, steps }) {
  switch (stage) {
    case "download": {
      const size = `${megabytes.format(loaded / 1e6)} MB`;
      if (total > 0) {
        setProgress(`Modell laden · ${size} von ${megabytes.format(total / 1e6)} MB`, loaded, total);
      } else {
        setProgress(loaded ? `Modell laden · ${size}` : "Modell laden …");
      }
      break;
    }
    case "runtime":
      setProgress("Browser-Laufzeit starten …");
      break;
    case "prepare":
      setProgress(`Modell vorbereiten · ${backendNames[backend]}`);
      break;
    case "fallback":
      setProgress("Wechsel zu WebAssembly …");
      break;
    case "sample":
      setRuntime("busy", backendNames[backend]);
      setProgress(`Berechnung · Schritt ${step} von ${steps}`, step, steps);
      break;
  }
}

function showResult(pixels, backend, elapsed, completed) {
  const context = canvas.getContext("2d");
  const image = context.createImageData(MODEL_RESOLUTION, MODEL_RESOLUTION);
  for (const [index, shade] of pixels.entries()) {
    image.data.set([shade, shade, shade, 255], index * 4);
  }
  context.putImageData(image, 0, 0);
  const subject = subjectNames[completed.subject];
  canvas.setAttribute("aria-label", `Generierte Skizze: ${subject}, Seed ${completed.seed}`);
  result = completed;
  paperMessage.hidden = true;
  canvas.hidden = false;
  resultDetails.textContent = `${subject} · Seed ${completed.seed} · ${MODES[completed.mode]} Schritte`;
  download.disabled = false;
  exportSize.disabled = false;
  setRuntime("ready", backendNames[backend]);
  const duration = elapsed < 100 ? `${Math.max(1, Math.round(elapsed))} ms` : `${seconds.format(elapsed / 1000)} s`;
  showNotice(`Skizze fertig in ${duration}.`);

  if (matchMedia("(max-width: 650px)").matches && canvas.getBoundingClientRect().top >= window.innerHeight) {
    preview.scrollIntoView({ block: "start" });
  }
}

function failGeneration(message) {
  worker?.terminate();
  worker = undefined;
  job = undefined;
  setBusy(false);
  setRuntime("error", "Berechnung fehlgeschlagen");
  if (!result) paperMessage.textContent = "Hier erscheint deine Skizze.";
  showError(message);
}

function getWorker() {
  if (worker) return worker;
  const instance = new Worker(new URL("./generator.worker.mjs", import.meta.url), { type: "module" });
  instance.addEventListener("message", ({ data }) => {
    if (worker !== instance || !job) return;
    if (data.type === "progress") {
      updateProgress(data);
    } else if (data.type === "result") {
      const completed = job;
      job = undefined;
      setBusy(false);
      showResult(data.pixels, data.backend, data.elapsed, completed);
    } else if (data.type === "error") {
      failGeneration(data.message);
    }
  });
  instance.addEventListener("error", () => {
    if (worker !== instance) return;
    failGeneration("Die Browser-Laufzeit konnte nicht gestartet werden. Prüfe den statischen Build oder verwende einen aktuellen Browser.");
  });
  worker = instance;
  return instance;
}

function randomizeSeed() {
  seedField.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
  seedField.setCustomValidity("");
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!manifest || job) return;
  const fields = new FormData(form);
  const seed = Number(fields.get("seed"));
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    seedField.setCustomValidity("Gib eine ganze Zahl zwischen 0 und 4294967295 ein.");
    seedField.reportValidity();
    return;
  }
  showError();
  showNotice();
  job = { subject: fields.get("subject"), mode: fields.get("mode"), seed };
  setRuntime("busy", "Berechnung läuft");
  setBusy(true);
  if (!result) paperMessage.textContent = "Die Skizze entsteht …";
  setProgress("Berechnung vorbereiten …");
  try {
    getWorker().postMessage({ type: "generate", manifest, ...job });
  } catch {
    failGeneration("Dieser Browser konnte den Hintergrundprozess nicht starten. Versuche es mit einem aktuellen Browser.");
  }
});

cancel.addEventListener("click", () => {
  if (!job) return;
  worker?.terminate();
  worker = undefined;
  job = undefined;
  setBusy(false);
  setRuntime("ready", "Modell verfügbar");
  if (!result) paperMessage.textContent = "Hier erscheint deine Skizze.";
  showNotice("Berechnung abgebrochen.");
});

seedField.addEventListener("input", () => seedField.setCustomValidity(""));
document.querySelector("#randomize").addEventListener("click", randomizeSeed);

download.addEventListener("click", () => {
  if (!result) return;
  const size = Number(exportSize.value);
  const { subject, seed, mode } = result;
  let output = canvas;
  if (size !== MODEL_RESOLUTION) {
    output = document.createElement("canvas");
    output.width = size;
    output.height = size;
    const context = output.getContext("2d");
    context.imageSmoothingEnabled = false;
    context.drawImage(canvas, 0, 0, size, size);
  }
  output.toBlob((blob) => {
    if (!blob) {
      showError("Das PNG konnte nicht gespeichert werden.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bild-ai-${subject}-${seed}-${MODES[mode]}-steps-${size}px.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }, "image/png");
});

async function initialize() {
  if (location.protocol === "file:") return;
  if (typeof Worker !== "function" || typeof WebAssembly !== "object" ||
      !globalThis.crypto?.getRandomValues || !canvas.getContext("2d")) {
    setRuntime("error", "Browser nicht unterstützt");
    showError("Dieser Browser kann keine Skizzen berechnen. Öffne das Studio in einem aktuellen Browser.");
    return;
  }

  randomizeSeed();
  let response;
  try {
    response = await fetch(new URL("./model/manifest.json", import.meta.url), { cache: "no-cache" });
  } catch {
    setRuntime("error", "Modell nicht erreichbar");
    showError("Das Modellmanifest konnte nicht geladen werden. Prüfe den lokalen Webserver und lade die Seite neu.");
    return;
  }
  if (!response.ok) {
    setRuntime("error", "Modell nicht verfügbar");
    showError("Das Modellmanifest fehlt. Lege manifest.json und denoiser.onnx im Ordner model ab und lade die Seite neu.");
    return;
  }
  try {
    manifest = validateManifest(await response.json());
  } catch {
    setRuntime("error", "Modell nicht kompatibel");
    showError("Das Modellmanifest ist ungültig. Prüfe die Modelldateien und lade die Seite neu.");
    return;
  }

  setRuntime("ready", "Modell verfügbar");
  settingsFields.disabled = false;
  generate.disabled = false;
  if (manifest.modelBytes) {
    const size = megabytes.format(manifest.modelBytes / 1e6);
    showNotice(`Beim ersten Start lädt die Seite das Modell (${size} MB).`);
  }
}

initialize();

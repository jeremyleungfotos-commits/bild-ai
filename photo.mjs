import { LANDSCAPES, MODES, SUBJECTS, fusionDraftSubject, gradePixels, parsePrompt } from "./photo-prompt.mjs?v=free-fusion";
import { EYE_COLORS, NOSE_COLORS, applyEyeColor, applyMark } from "./photo-details.mjs?v=free-prompt";
import { prismEndpoint } from "./prism-config.mjs?v=prism";

const form = document.querySelector("#photo-form");
const seedField = document.querySelector("#photo-seed");
const random = document.querySelector("#photo-random");
const generate = document.querySelector("#photo-generate");
const cancel = document.querySelector("#photo-cancel");
const canvas = document.querySelector("#photo-image");
const status = document.querySelector("#photo-status");
const error = document.querySelector("#photo-error");
const promptNote = document.querySelector("#photo-prompt-note");
const download = document.querySelector("#photo-download");
const upscale = document.querySelector("#photo-upscale");
const progressPanel = document.querySelector("#photo-progress");
const progress = document.querySelector("#generation-progress");
const percent = document.querySelector("#generation-percent");
const engineSelect = document.querySelector("#photo-engine");
const prompt = document.querySelector("#photo-prompt");
const accessCode = document.querySelector("#photo-access-code");
const localQuality = document.querySelector("#photo-quality");
const onlineQuality = document.querySelector("#photo-online-quality");
const qualityLabel = document.querySelector('label[for="photo-quality"]');
const onlineInfo = document.querySelector("#photo-online-info");
const prismLanguage = document.querySelector("#photo-prism-language");
const onHost = ["localhost", "127.0.0.1"].includes(location.hostname);
const imageEndpoint = onHost ? "/generate" : prismEndpoint;
let onlineRequest;

function updateProgress(value) {
  progress.value = Math.max(progress.value, Math.min(100, value));
  percent.textContent = `${Math.round(progress.value)} %`;
}
let worker;
let engine;
let filename;
let finishedImage;
const workerSources = new Map();
let showProcess = true;
const live = document.querySelector("#photo-live");
const code = document.querySelector("#process-code");
const codeBlock = document.querySelector("#process-code-block");
const codePhase = document.querySelector("#process-code-phase");
const sourceLink = document.querySelector("#process-source-link");

function clearLive() {
  live.hidden = true;
  canvas.hidden = !filename;
  document.querySelector("#photo-empty").hidden = Boolean(filename);
}

function showCode(source, phase, label) {
  const begin = `// phase: ${phase}\n`;
  const start = source.indexOf(begin);
  if (start === -1) return;
  const excerpt = source.slice(start + begin.length).split("// end phase")[0].trimEnd();
  const lines = excerpt.split("\n");
  const indentation = lines[0].match(/^ */)[0].length;
  code.textContent = lines.map(line => line.slice(indentation)).join("\n");
  codeBlock.hidden = false;
  codePhase.textContent = label;
}
const processToggle = document.querySelector("#process-toggle");
const processPanel = document.querySelector("#process-panel");
const processFrames = document.querySelector("#process-frames");
const processDescription = document.querySelector("#process-description");
const references = document.querySelector("#process-references");
const referenceImage = document.querySelector("#reference-grid");
const referenceCaption = document.querySelector("#reference-caption");
const referenceCredit = document.querySelector("#reference-credit");
let reference;
let referenceIndex = 0;
let referenceTimer;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function showReferenceFrame() {
  referenceImage.style.left = `${-100 * (referenceIndex % 6)}%`;
  referenceImage.style.top = `${-100 * Math.floor(referenceIndex / 6)}%`;
}

function showReferences() {
  clearInterval(referenceTimer);
  references.hidden = !showProcess || !reference;
  if (references.hidden) return;
  const { subject, model, coat } = reference;
  const asset = model === "sphynx" ? "cat-sphynx" : model === "cat-colors" ? `cat-${coat}`
    : model === "cat" ? (coat === "black-white" ? "cat-black-white" : "cat-specialist")
    : model === "dog" ? "dog-specialist" : subject;
  const name = SUBJECTS[subject].name;
  referenceImage.alt = `Referenzfoto zum Motiv ${name}`;
  const imageUrl = new URL(`./references/${asset}.webp`, import.meta.url).href;
  if (referenceImage.src !== imageUrl) referenceImage.src = imageUrl;
  referenceCaption.textContent = `Beispielfotos zum Motiv ${name}`;
  referenceCredit.href = model === "sphynx" ? "https://www.robots.ox.ac.uk/~vgg/data/pets/" : model === "cat" || model === "dog" || model === "cat-colors" ? "https://github.com/clovaai/stargan-v2#animal-faces-hq-dataset-afhq"
    : "./licenses/scene-data.html";
  showReferenceFrame();
  if (!reducedMotion.matches) {
    referenceTimer = setInterval(() => {
      referenceIndex = (referenceIndex + 1) % 12;
      showReferenceFrame();
    }, 260);
  }
}
processToggle.addEventListener("click", () => {
  showProcess = !showProcess;
  processPanel.hidden = !showProcess;
  showReferences();
  processToggle.setAttribute("aria-expanded", String(showProcess));
  processToggle.textContent = showProcess ? "Prozess ausblenden" : "Prozess anzeigen";
});
function addProcessFrame(data) {
  if (data.leading !== false) {
    live.getContext("2d").putImageData(new ImageData(data.pixels, 120, 120), 0, 0);
    live.setAttribute("aria-label", data.label);
    live.hidden = false;
    canvas.hidden = true;
    document.querySelector("#photo-empty").hidden = true;
  }
  if ([4, 8, 16, 32, 64].includes(data.progressStep)) {
    recordFrame(data.pixels, `Nach ${data.progressStep} Schritten`);
  }
}

function recordFrame(pixels, label) {
  const figure = document.createElement("figure");
  const image = document.createElement("canvas");
  image.width = image.height = 120;
  image.getContext("2d").putImageData(new ImageData(pixels, 120, 120), 0, 0);
  const caption = document.createElement("figcaption");
  caption.textContent = label;
  figure.append(image, caption);
  processFrames.replaceChildren(figure);
}
const detailLabels = { 24: "Sehr grob", 40: "Grob", 64: "Mittel", 96: "Gut", 120: "Sehr gut" };
const portraitDetails = { "very-low": 24, low: 40, balanced: 64, high: 96, extreme: 120, portrait: 120 };

async function revealPortrait(pixels, detail, active) {
  const full = document.createElement("canvas");
  full.width = full.height = 120;
  full.getContext("2d").putImageData(new ImageData(pixels, 120, 120), 0, 0);
  const blocks = [6, 10, 16, 24, 40, 64, 96, 120].filter(size => size < detail);
  blocks.push(detail);
  const coarse = document.createElement("canvas");
  const view = live.getContext("2d");
  view.imageSmoothingEnabled = false;
  canvas.hidden = true;
  live.hidden = false;
  document.querySelector("#photo-empty").hidden = true;

  function displayStage(label) {
    live.setAttribute("aria-label", label);
    status.textContent = label;
    codePhase.textContent = label;
  }

  const gridSize = blocks[0];
  const tileSize = 120 / gridSize;
  const lastDiagonal = 2 * (gridSize - 1);
  coarse.width = coarse.height = gridSize;
  coarse.getContext("2d").drawImage(full, 0, 0, gridSize, gridSize);
  view.clearRect(0, 0, 120, 120);

  for (let diagonal = 0; diagonal <= lastDiagonal; diagonal++) {
    if (!active()) return false;
    view.save();
    view.beginPath();
    for (let y = 0; y < gridSize; y++) {
      for (let x = 0; x < gridSize; x++) {
        const distance = (gridSize - 1 - x) + (gridSize - 1 - y);
        if (distance === diagonal) view.rect(x * tileSize, y * tileSize, tileSize, tileSize);
      }
    }
    view.clip();
    view.drawImage(coarse, 0, 0, 120, 120);
    view.restore();
    updateProgress(66 + 16 * (diagonal + 1) / (lastDiagonal + 1));
    displayStage(`Bildaufbau · ${diagonal + 1} / ${lastDiagonal + 1} · ${gridSize} × ${gridSize}`);
    await new Promise(resolve => setTimeout(resolve, diagonal === lastDiagonal ? 600 : 140));
  }

  for (const [index, resolution] of blocks.slice(1).entries()) {
    if (!active()) return false;
    coarse.width = coarse.height = resolution;
    coarse.getContext("2d").drawImage(full, 0, 0, resolution, resolution);
    view.drawImage(coarse, 0, 0, 120, 120);
    updateProgress(82 + 17 * (index + 1) / (blocks.length - 1));
    displayStage(`Bild wird schärfer · ${resolution} × ${resolution}`);
    if (detailLabels[resolution]) {
      recordFrame(view.getImageData(0, 0, 120, 120).data, `${detailLabels[resolution]} · ${resolution} × ${resolution}`);
    }
    await new Promise(resolve => setTimeout(resolve, 260));
  }
  return active();
}

function setBusy(busy) {
  if (!busy) {
    reference = undefined;
    showReferences();
  }
  const prism = engineSelect.value === "prism";
  generate.disabled = busy || (!prism && !supported());
  document.querySelector("#photo-settings").disabled = busy;
  seedField.disabled = busy || prism;
  random.disabled = busy;
  cancel.hidden = !busy;
  download.disabled = busy || !filename;
  upscale.disabled = busy || !finishedImage || canvas.height >= 720;
}
function showError(message) {
  error.textContent = message;
  error.hidden = !message;
}
function resetWorker() {
  worker?.terminate();
  worker = undefined;
  engine = undefined;
}
function supported() {
  return location.protocol !== "file:" && typeof Worker === "function" && typeof WebAssembly === "object";
}
function syncEngine() {
  const online = engineSelect.value === "prism";
  const fusion = engineSelect.value === "fusion";
  const usesPrism = online || fusion;
  const remote = usesPrism && !onHost && Boolean(imageEndpoint);
  document.querySelector("#photo-subject-setting").hidden = online;
  document.querySelector("#photo-tone-setting").hidden = online;
  document.querySelector("#photo-seed-setting").hidden = online;
  document.querySelector("#photo-online-access").hidden = !remote;
  document.querySelector("#photo-prism-language-setting").hidden = !online && !fusion;
  prismLanguage.disabled = !online && !fusion;
  document.querySelector("#photo-prompt-setting").hidden = !usesPrism;
  prompt.disabled = !usesPrism;
  document.querySelector("#photo-quality-help").hidden = online;
  document.querySelector(".process-controls").hidden = online;
  document.querySelector("#process-panel").hidden = online || !showProcess;
  document.querySelector(".process-source").hidden = online;
  localQuality.disabled = localQuality.hidden = online;
  onlineQuality.disabled = onlineQuality.hidden = !online;
  qualityLabel.htmlFor = online ? onlineQuality.id : localQuality.id;
  document.querySelector('label[for="photo-subject"]').textContent = fusion ? "Motiv bei leerem Prompt" : "Motiv";
  accessCode.disabled = !remote;
  accessCode.required = remote;
  prompt.required = online;
  promptNote.hidden = true;
  progressPanel.hidden = true;
  percent.hidden = false;
  onlineInfo.hidden = !usesPrism;
  onlineInfo.textContent = imageEndpoint
    ? (onHost ? "Das Bild wird auf diesem PC berechnet." : "Dein Prompt wird auf dem verbundenen PC verarbeitet.")
    : "Prism benötigt die Verbindung zum PC, auf dem das Modell läuft.";
  if (fusion && imageEndpoint) onlineInfo.textContent = "Für bekannte Motive nutzt Fusion Jeremys Entwurf. Andere Motive erzeugt Prism direkt.";
  status.textContent = online ? "" : "Modellauflösung 120 × 120 px";
  showError(!online && !supported() ? "Öffne das Fotostudio über einen Webserver in einem aktuellen Browser mit WebAssembly." : "");
  setBusy(false);
}
engineSelect.addEventListener("change", syncEngine);
syncEngine();

function sendPrism(payload, code, signal) {
  const headers = { "Content-Type": "application/json" };
  if (code) headers.Authorization = `Bearer ${code}`;
  return fetch(imageEndpoint, { method: "POST", headers, body: JSON.stringify(payload), redirect: "error", signal });
}

async function generateOnline(values, fusion) {
  if (!imageEndpoint) {
    showError("Für Prism wurde noch keine Verbindung zum Modell-PC eingerichtet. Jeremys KI läuft direkt im Browser.");
    return;
  }
  const description = fusion?.prompt ?? values.get("prompt").trim();
  if (!description) {
    showError("Beschreibe zuerst das gewünschte Bild.");
    prompt.focus();
    return;
  }
  const code = values.get("accessCode")?.trim();
  if (!onHost && !/^[a-zA-Z0-9_-]{24,256}$/.test(code ?? "")) {
    showError("Gib den Studio-Zugangscode ein.");
    if (fusion) {
      progressPanel.hidden = true;
      setBusy(false);
    }
    accessCode.focus();
    return;
  }
  const request = new AbortController();
  onlineRequest = request;
  const signal = request.signal;
  const format = fusion?.format ?? values.get("format");
  const quality = fusion?.quality ?? values.get("onlineQuality");
  const language = values.get("language");
  showError("");
  setBusy(true);
  progress.removeAttribute("value");
  percent.hidden = true;
  progressPanel.hidden = false;
  const hasDraft = Boolean(fusion?.draft);
  status.textContent = hasDraft ? "Prism verfeinert Jeremys Entwurf …" : "Prism erzeugt dein Bild aus dem Prompt …";
  let imageUrl;
  try {
    const payload = { prompt: description, format, quality, language };
    if (fusion) payload.seed = fusion.seed;
    if (hasDraft) Object.assign(payload, { draft: fusion.draft, promptPriority: fusion.promptPriority });
    const response = await sendPrism(payload, code, signal);
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw new Error(problem?.message || "Prism ist gerade nicht erreichbar. Prüfe, ob der Modell-PC und der Prism-Dienst laufen.");
    }
    if (response.headers.get("Content-Type") !== "image/png") {
      throw new Error("Prism hat kein PNG zurückgegeben.");
    }
    imageUrl = URL.createObjectURL(await response.blob());
    const image = new Image();
    image.src = imageUrl;
    await image.decode();
    if (signal.aborted) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    const label = hasDraft ? "Fusion · Jeremys KI + Prism" : "Prism";
    finishedImage = { original: image, format, label };
    filename = hasDraft ? `bild-ai-fusion-${fusion.seed}.png` : "bild-ai-prism.png";
    canvas.setAttribute("aria-label", `Generiertes Bild · ${label}`);
    clearLive();
    document.querySelector("#photo-size").textContent = `${canvas.width} × ${canvas.height} px`;
    document.querySelector("#photo-details").textContent = `${label} · PNG · ${canvas.width} × ${canvas.height}`;
    status.textContent = `Bild fertig · ${label}`;
    if (hasDraft) codePhase.textContent = "Entwurf aus Jeremys KI · mit Prism verfeinert";
  } catch (failure) {
    if (!signal.aborted) {
      status.textContent = hasDraft ? "Jeremys Entwurf bleibt verfügbar." : "";
      showError(failure instanceof TypeError ? "Prism ist gerade nicht erreichbar. Prüfe, ob der Modell-PC und der Prism-Dienst laufen." : failure.message);
    }
  } finally {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    if (onlineRequest === request) {
      onlineRequest = undefined;
      progressPanel.hidden = true;
      percent.hidden = false;
      setBusy(false);
    }
  }
}
function chooseRandomSeed() {
  seedField.value = crypto.getRandomValues(new Uint32Array(1))[0];
}
chooseRandomSeed();
random.addEventListener("click", chooseRandomSeed);
cancel.addEventListener("click", () => {
  const wasOnline = Boolean(onlineRequest);
  onlineRequest?.abort();
  onlineRequest = undefined;
  resetWorker();
  setBusy(false);
  clearLive();
  progressPanel.hidden = true;
  status.textContent = wasOnline ? "Warten abgebrochen." : "Berechnung abgebrochen.";
});

function fusionQuality(mode) {
  if (["very-low", "low"].includes(mode)) return "low";
  return ["high", "extreme"].includes(mode) ? "high" : "medium";
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (generate.disabled) return;
  const values = new FormData(form);
  promptNote.hidden = true;
  if (engineSelect.value === "prism") {
    void generateOnline(values);
    return;
  }
  const fusion = engineSelect.value === "fusion";
  if (fusion && !imageEndpoint) {
    showError("Für Fusion wurde noch keine Verbindung zum Modell-PC eingerichtet.");
    return;
  }
  if (fusion && !onHost && !/^[a-zA-Z0-9_-]{24,256}$/.test(values.get("accessCode")?.trim() ?? "")) {
    showError("Gib den Studio-Zugangscode ein.");
    accessCode.focus();
    return;
  }
  const description = fusion ? values.get("prompt").trim() : "";
  const draftSubject = fusion && description ? fusionDraftSubject(description) : undefined;
  if (fusion && description && !draftSubject) {
    const wide = /\b(?:wallpaper|hintergrundbild|breitbild|querformat|16:9)\b/i.test(description);
    processFrames.replaceChildren();
    codeBlock.hidden = true;
    sourceLink.hidden = true;
    codePhase.textContent = "Prism verarbeitet den freien Prompt direkt.";
    processDescription.textContent = "Für dieses Motiv entsteht das Bild direkt aus dem Prompt.";
    promptNote.textContent = "Prism übernimmt dieses freie Motiv direkt aus deinem Prompt.";
    promptNote.hidden = false;
    void generateOnline(values, {
      format: wide ? "wide" : values.get("format"),
      quality: fusionQuality(values.get("mode")),
      seed: Number(values.get("seed")),
    });
    return;
  }
  if (!supported()) return;
  let settings;
  try {
    const selected = { subject: values.get("subject"), format: values.get("format"), tone: values.get("tone") };
    settings = fusion ? parsePrompt(description, selected.subject, selected.format, selected.tone, draftSubject) : selected;
  } catch (error) {
    status.textContent = "";
    showError(error.message);
    return;
  }
  const { subject, tone, format, coat, mark, markPosition, breed, eyes, unsupported } = settings;
  const mode = values.get("mode");
  const useCoatModel = subject === "cat" && ["black", "white", "orange"].includes(coat);
  const selectedEngine = breed === "sphynx" ? "sphynx" : useCoatModel ? "cat-colors"
    : mode === "portrait" && !coat ? "portrait"
    : subject === "cat" || subject === "dog" ? subject : "scenes";
  if (mode === "portrait" && subject !== "cat" && subject !== "dog") {
    showError("Wähle für dieses Motiv eine Stufe von «Sehr schwach» bis «Extrem hoch».");
    return;
  }
  if (fusion) {
    promptNote.textContent = `Motiv für Jeremys Entwurf: ${SUBJECTS[subject].name}.`;
    promptNote.hidden = false;
  }
  const seed = Number(values.get("seed"));
  const modelSubject = subject === "landscape" ? LANDSCAPES[seed % LANDSCAPES.length] : subject;
  progress.value = 0;
  updateProgress(0);
  progressPanel.hidden = false;
  showError("");
  processFrames.replaceChildren();
  reference = { subject: modelSubject, model: selectedEngine, coat };
  referenceIndex = 0;
  showReferences();
  clearLive();
  codeBlock.hidden = true;
  codePhase.textContent = "Berechnung wird vorbereitet …";
  processDescription.textContent = selectedEngine === "scenes"
    ? "Ausgewählte Zwischenstände der Bildverfeinerung."
    : "Die aktuelle Qualitätsstufe des Porträts.";
  setBusy(true);
  status.textContent = "Fotomodell wird vorbereitet …";
  try {
    const module = selectedEngine === "scenes" ? "./scene.worker.mjs" : "./photo.worker.mjs";
    const sourceUrl = new URL(module, import.meta.url);
    sourceUrl.searchParams.set("v", "free-prompt");
    sourceLink.href = sourceUrl;
    sourceLink.hidden = false;
    let source = "";
    let phase;
    let phaseLabel;
    const activeWorker = () => worker === currentWorker && worker.onmessage === onMessage;
    if (engine !== selectedEngine) {
      resetWorker();
      worker = new Worker(sourceUrl, { type: "module" });
      engine = selectedEngine;
    }
    const currentWorker = worker;
    if (!workerSources.has(module)) {
      workerSources.set(module, fetch(sourceUrl).then(response => {
        if (!response.ok) throw new Error("Worker source unavailable");
        return response.text();
      }).catch(error => {
        workerSources.delete(module);
        throw error;
      }));
    }
    workerSources.get(module).then(text => {
      if (!activeWorker()) return;
      source = text.replaceAll("\r\n", "\n");
      if (phase) showCode(source, phase, phaseLabel);
    }).catch(() => {
      if (activeWorker()) codePhase.textContent = "Code konnte nicht geladen werden.";
    });
    const onMessage = async ({ data }) => {
      if (Number.isFinite(data.progress)) updateProgress(data.progress);
      if (data.phase) {
        phase = data.phase;
        phaseLabel = data.status ?? data.label;
        showCode(source, phase, phaseLabel);
      }
      if (data.frame) {
        addProcessFrame(data);
        return;
      }
      if (data.status) {
        status.textContent = data.status;
        return;
      }
      if (data.error) {
        setBusy(false);
        progressPanel.hidden = true;
        status.textContent = "Berechnung fehlgeschlagen.";
        showError(data.error);
        resetWorker();
        clearLive();
        return;
      }
      if (eyes) applyEyeColor(data.pixels, eyes);
      if (mark) applyMark(data.pixels, mark, markPosition, subject, format, tone);
      gradePixels(data.pixels, tone);
      const width = selectedEngine === "scenes" ? 120 : portraitDetails[mode];
      if (selectedEngine !== "scenes") {
        updateProgress(66);
        code.textContent = revealPortrait.toString();
        codeBlock.hidden = false;
        phase = undefined;
        if (!await revealPortrait(data.pixels, width, activeWorker)) return;
      }
      live.hidden = true;
      if (!fusion) setBusy(false);
      const height = format === "wide" ? 68 : 120;
      const firstRow = (120 - height) / 2;
      const pixels = data.pixels.subarray(firstRow * 120 * 4, (firstRow + height) * 120 * 4);
      const original = document.createElement("canvas");
      original.width = 120;
      original.height = height;
      original.getContext("2d").putImageData(new ImageData(pixels, 120, height), 0, 0);
      canvas.width = width;
      canvas.height = Math.round(height * width / 120);
      canvas.getContext("2d").drawImage(original, 0, 0, canvas.width, canvas.height);
      canvas.hidden = false;
      canvas.setAttribute("aria-label", `Generiertes Bild · ${SUBJECTS[subject].name}`);
      document.querySelector("#photo-empty").hidden = true;
      filename = `bild-ai-${subject}-${seed}.png`;
      download.disabled = fusion;
      upscale.disabled = fusion;
      document.querySelector("#photo-size").textContent = `${canvas.width} × ${canvas.height} px`;
      const coatNames = { black: "schwarzes Fell", white: "weisses Fell", orange: "oranges Fell", "black-white": "schwarz-weisses Fell" };
      const label = [breed === "sphynx" ? "Sphynx" : SUBJECTS[subject].name, coatNames[coat], eyes && `Augen ${EYE_COLORS[eyes].name}`, mark && `${markPosition ? "Bildpunkt" : "Nasenpunkt"} ${NOSE_COLORS[mark].name}`]
        .filter(Boolean).join(" · ");
      finishedImage = { original, format, label };
      document.querySelector("#photo-details").textContent = `${label} · PNG · ${canvas.width} × ${canvas.height}${format === "wide" ? " · Ausschnitt" : ""}`;
      const backend = data.backend === "webgpu" ? "WebGPU" : "WebAssembly";
      const effort = data.steps ? `${data.steps} Schritte · ` : "";
      codePhase.textContent = "Abgeschlossen · letzter Berechnungsschritt";
      updateProgress(100);
      status.textContent = `Bild fertig · ${backend} · ${effort}Modellschritt ${data.step}`;
      if (fusion) {
        reference = undefined;
        showReferences();
        codePhase.textContent = "Jeremys Entwurf ist fertig · Prism übernimmt";
        const subjectNames = { cat: coat ? `${coat.replace("-", " and ")} cat` : breed === "sphynx" ? "Sphynx cat" : "cat",
          dog: "dog", car: "car", landscape: "landscape", mountain: "mountain landscape", forest: "forest", coast: "coastal landscape" };
        const description = values.get("prompt").trim() || `A photograph of a ${subjectNames[subject]}`;
        if (!values.get("prompt").trim()) values.set("language", "en");
        const draft = original.toDataURL("image/png").split(",")[1];
        await generateOnline(values, {
          prompt: description, format, quality: fusionQuality(mode), draft, seed,
          promptPriority: Boolean(unsupported?.length),
        });
      }
    };
    worker.onmessage = onMessage;
    worker.onerror = () => {
      resetWorker();
      setBusy(false);
      progressPanel.hidden = true;
      status.textContent = "Berechnung fehlgeschlagen.";
      clearLive();
      showError("Die lokale Browser-Laufzeit konnte nicht gestartet werden.");
    };
    worker.postMessage({ seed, subject: modelSubject, mode, engine: selectedEngine, coat });
  } catch {
    setBusy(false);
    progressPanel.hidden = true;
    showError("Die lokale Browser-Laufzeit konnte nicht gestartet werden.");
  }
});
upscale.addEventListener("click", () => {
  if (!finishedImage || upscale.disabled) return;
  const { original, format, label } = finishedImage;
  const width = format === "wide" ? 1280 : 720;
  const height = 720;
  const cropHeight = original.width * height / width;
  const firstRow = (original.height - cropHeight) / 2;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(original, 0, firstRow, original.width, cropHeight, 0, 0, width, height);
  filename = filename.replace(/\.png$/, "-720p.png");
  upscale.disabled = true;
  document.querySelector("#photo-size").textContent = `${width} × ${height} px`;
  document.querySelector("#photo-details").textContent = `${label} · PNG · ${width} × ${height} · hochskaliert`;
  status.textContent = "Bild auf 720p hochskaliert.";
});

download.addEventListener("click", () => {
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = filename;
  link.click();
});



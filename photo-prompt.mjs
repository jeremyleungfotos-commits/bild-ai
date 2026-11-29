export const SUBJECTS = {
  cat: { name: "Katze", words: /\b(katzen?|katzenportrat|kater|kitten|cats?|katzchen|sphynx|nacktkatzen?)\b/ },
  dog: { name: "Hund", words: /\b(hunde?|dogs?|welpe|puppy)\b/ },
  car: { name: "Auto", words: /\b(autos?|fahrzeuge?|wagen|cars?|pkw|sportwagen)\b/ },
  landscape: { name: "Landschaft", words: /\b(landschaft(?:en)?|landscapes?|naturpanorama)\b/ },
  mountain: { name: "Berge", words: /\b(berge?n?|gebirge|alpen|mountains?)\b/ },
  forest: { name: "Wald", words: /\b(wald|walder|forests?|waldlandschaft|forst)\b/ },
  coast: { name: "Küste", words: /\b(kuste|kusten|coast|strand|strande|beach|meer|ocean|sea)\b/ },
};

export const SCENE_CLASSES = ["cat", "dog", "car", "truck", "mountain", "forest", "coast"];
export const LANDSCAPES = ["mountain", "forest", "coast"];

export const MODES = { "very-low": 4, low: 8, balanced: 16, high: 32, extreme: 64 };

export function fusionDraftSubject(prompt) {
  const text = prompt.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss");
  const [mainClause] = text.split(/[,;.!?]|\s+(?:mit|with|wearing|in|im|auf|on|vor|before|neben|near|behind|hinter|unter|under|vorbei)\s+/u, 1);
  const matches = Object.entries(SUBJECTS).filter(([, subject]) => subject.words.test(mainClause)).map(([key]) => key);
  const specific = matches.filter(key => key !== "landscape");
  const subjects = specific.length ? specific : matches;
  if (subjects.length !== 1 || /\b(?:und|and|oder|or|ohne|without|statt|instead|kein\w*|no)\b/u.test(mainClause)) {
    return undefined;
  }
  return subjects[0];
}

export function parsePrompt(prompt, selected, format, tone, draftSubject) {
  const text = prompt.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss");
  const matches = Object.entries(SUBJECTS).flatMap(([key, value]) => {
    const match = value.words.exec(text);
    return match ? [{ key, index: match.index }] : [];
  }).sort((left, right) => left.index - right.index);
  const specific = matches.filter(match => match.key !== "landscape");
  const resolved = specific.length ? specific : matches;
  const subject = draftSubject ?? resolved[0]?.key ?? selected;
  if (!subject) throw new Error("Nenne im Prompt ein bekanntes Motiv oder wähle eines im Menü.");
  const hairless = subject === "cat" && text.match(/\b(nackt(?:e[nmrs]?)?|haarlos(?:e[nmrs]?)?|hairless|sphynx|nacktkatzen?)\b/u);
  const additionalSubjects = matches.filter(match => match.key !== subject &&
    !(match.key === "landscape" && LANDSCAPES.includes(subject)));
  const bicolor = subject === "cat" && text.match(/\b(?:(?:schwarz(?:e[nmrs]?)?)[ -]+(?:und[ -]+)?weiss(?:e[nmrs]?)?|weiss(?:e[nmrs]?)?[ -]+(?:und[ -]+)?schwarz(?:e[nmrs]?)?|black[ -]+(?:and[ -]+)?white|white[ -]+(?:and[ -]+)?black)\s+(?:katze|kater|katzenportrat|cat|kitten)\b/u);
  const coatPatterns = [
    [/\b(schwarz(?:e[nmrs]?)?|black)\s+(?:katze|kater|katzenportrat|cat|kitten)\b/u, "black"],
    [/\b(weiss(?:e[nmrs]?)?|white)\s+(?:katze|kater|katzenportrat|cat|kitten)\b/u, "white"],
    [/\b(orange(?:farbene[nmrs]?|ne[nmrs]?|s)?|rot(?:e[nmrs]?)?|ginger)\s+(?:katze|kater|katzenportrat|cat|kitten)\b/u, "orange"],
  ];
  const solid = !bicolor && subject === "cat"
    ? coatPatterns.map(([pattern, color]) => ({ match: text.match(pattern), color })).find(item => item.match)
    : undefined;
  const matchedMark = text.match(
    /\b(rot(?:e[nmrs]?)?|red|blau(?:e[nmrs]?)?|blue|grun(?:e[nmrs]?)?|green|gelb(?:e[nmrs]?)?|yellow|rosa(?:nen)?|pink)\s+(?:punkt|fleck|dot|spot)\s+(auf\s+(?:(?:der|ihrer|seiner|den)\s+)?nase|on\s+(?:(?:the|its)\s+)?nose|oben rechts|oben links|unten rechts|unten links|in der mitte|top right|top left|bottom right|bottom left|in the center)\b/u);
  const positions = {
    "oben rechts": "top-right", "top right": "top-right", "oben links": "top-left", "top left": "top-left",
    "unten rechts": "bottom-right", "bottom right": "bottom-right", "unten links": "bottom-left", "bottom left": "bottom-left",
    "in der mitte": "center", "in the center": "center",
  };
  const position = positions[matchedMark?.[2]];
  const animal = subject === "cat" || subject === "dog";
  const markMatch = position || animal ? matchedMark : null;
  const eyeMatch = animal && text.match(
    /\b(grun(?:e[nmrs]?)?|green|emerald|blau(?:e[nmrs]?)?|blue|braun(?:e[nmrs]?)?|brown|bernsteinfarben(?:e[nmrs]?)?|amber)\s+(?:augen|eyes)\b/u);
  const eyeColors = { grun: "green", green: "green", emerald: "green", blau: "blue", blue: "blue", braun: "brown", brown: "brown",
    bernsteinfarben: "amber", amber: "amber" };
  const eyes = eyeMatch && Object.entries(eyeColors).find(([word]) => eyeMatch[1].startsWith(word))?.[1];
  const markColors = { rot: "red", red: "red", blau: "blue", blue: "blue", grun: "green", green: "green",
    gelb: "yellow", yellow: "yellow", rosa: "pink", pink: "pink" };
  const mark = markMatch && Object.entries(markColors).find(([word]) => markMatch[1].startsWith(word))?.[1];
  const looks = [
    [/\b(schwarz[ -]?weiss|graustufen|monochrom|monochrome|black and white)\b/, "mono"],
    [/\b(warm|warme|warmes|warmton|golden)\b/, "warm"],
    [/\b(kuhl|kuhle|kuhles|kalt|cool)\b/, "cool"],
  ];
  let remaining = text;
  for (const fragment of [bicolor?.[0], solid?.match[0], markMatch?.[0], hairless?.[0], eyeMatch?.[0]]) {
    if (fragment) remaining = remaining.replace(fragment, " ");
  }
  const recognizedTone = looks.find(([pattern]) => pattern.test(remaining))?.[1];
  for (const [pattern] of looks) remaining = remaining.replace(pattern, " ");
  const widePattern = /\b(wallpaper|hintergrundbild|hintergrundbilder|breitbild|querformat|16:9)\b/;
  const wallpaper = widePattern.test(remaining);
  remaining = remaining.replace(widePattern, " ");
  for (const value of Object.values(SUBJECTS)) remaining = remaining.replace(value.words, " ");
  const unsupported = remaining.match(/[\p{L}\p{N}]+/gu)?.filter(token =>
    !/^(mach|mache|erzeuge|generiere|erstelle|zeige|bitte|mir|ein|eine|einen|einer|einem|der|die|das|des|dem|den|mit|in|im|als|von|auf|und|fur|bild|foto|fotografie|portrat|create|make|generate|show|me|please|a|an|the|with|of|on|in|as|and|photo|picture|image|portrait)$/.test(token)) ?? [];
  unsupported.push(...additionalSubjects.map(match => SUBJECTS[match.key].name));
  if (hairless && (bicolor || solid)) unsupported.push("Fellfarbe bei Sphynx");

  const coat = hairless ? undefined : bicolor ? "black-white" : solid?.color;
  return { subject, tone: recognizedTone ?? tone, format: wallpaper ? "wide" : format,
    ...(coat ? { coat } : {}), ...(mark ? { mark } : {}), ...(position ? { markPosition: position } : {}), ...(hairless ? { breed: "sphynx" } : {}),
    ...(eyes ? { eyes } : {}), ...(unsupported.length ? { unsupported } : {}) };
}

export function gradePixels(pixels, tone) {
  if (tone === "natural") return;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (tone === "mono") {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    } else {
      const warmth = tone === "warm" ? 1 : -1;
      pixels[i] = r + warmth * 12;
      pixels[i + 2] = b - warmth * 14;
    }
  }
}

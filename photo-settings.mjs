export const SUBJECTS = {
  cat: { name: "Katze" },
  dog: { name: "Hund" },
  car: { name: "Auto" },
  landscape: { name: "Landschaft" },
  mountain: { name: "Berge" },
  forest: { name: "Wald" },
  coast: { name: "Küste" },
};

export const SCENE_CLASSES = ["cat", "dog", "car", "truck", "mountain", "forest", "coast"];
export const LANDSCAPES = ["mountain", "forest", "coast"];

export const MODES = { "very-low": 4, low: 8, balanced: 16, high: 32, extreme: 64 };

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

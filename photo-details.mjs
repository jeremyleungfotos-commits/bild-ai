export const NOSE_COLORS = {
  red: { name: "Rot", rgb: [235, 28, 36] },
  blue: { name: "Blau", rgb: [35, 99, 234] },
  green: { name: "Grün", rgb: [38, 172, 72] },
  yellow: { name: "Gelb", rgb: [251, 204, 36] },
  pink: { name: "Rosa", rgb: [236, 93, 157] },
};

function detectNose(pixels, subject) {
  // The portrait training crops center the face. Search near the expected nose
  // position for a compact pink or dark patch below the eyes.
  const luminance = (x, y) => {
    const index = (120 * y + x) * 4;
    return (pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722);
  };
  let bestScore = -Infinity;
  const expectedY = subject === "dog" ? 78 : 72;
  let center = [60, expectedY];
  for (let y = expectedY - 15; y <= expectedY + 11; y++) {
    for (let x = 43; x <= 77; x++) {
      let redness = 0;
      let darkContrast = 0;
      for (let offset = -2; offset <= 2; offset++) {
        const at = (120 * y + x + offset) * 4;
        redness += Math.max(0, Math.min(pixels[at] - pixels[at + 1], 56)
          - Math.max(0, pixels[at + 1] - pixels[at + 2] - 22));
        const local = luminance(x + offset, y);
        darkContrast += (luminance(x + offset, y - 5) + luminance(x + offset, y + 5)) / 2 - local;
      }
      const prior = 0.15 * (x - 60) ** 2 + 0.12 * (y - expectedY) ** 2;
      const score = 0.7 * redness / 5 + 0.38 * darkContrast / 5 - prior;
      if (score > bestScore) {
        bestScore = score;
        center = [x, y];
      }
    }
  }
  return center;
}

export function applyMark(pixels, mark, position, subject, format, colorTone) {
  const coordinates = {
    "top-left": [20, format === "wide" ? 40 : 20],
    "top-right": [99, format === "wide" ? 40 : 20],
    "bottom-left": [20, format === "wide" ? 79 : 99],
    "bottom-right": [99, format === "wide" ? 79 : 99],
    center: [60, 60],
  };
  const [x, y] = position ? coordinates[position] : detectNose(pixels, subject);
  const color = NOSE_COLORS[mark].rgb;
  const gray = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
  const radius = 4;
  for (let py = y - radius - 1; py <= y + radius + 1; py++) {
    for (let px = x - radius - 1; px <= x + radius + 1; px++) {
      const distance = Math.hypot(px - x, py - y);
      const alpha = 0.93 * Math.max(0, Math.min(1, radius + 0.65 - distance));
      const at = (120 * py + px) * 4;
      const shading = 0.82 + 0.18 * pixels[at] / 255;
      for (let channel = 0; channel < 3; channel++) {
        const pigment = colorTone === "mono" ? gray : color[channel];
        pixels[at + channel] = pixels[at + channel] * (1 - alpha) + pigment * shading * alpha;
      }
    }
  }
}


export const EYE_COLORS = {
  green: { name: "Grün", rgb: [96, 174, 70] },
  blue: { name: "Blau", rgb: [81, 150, 215] },
  brown: { name: "Braun", rgb: [152, 92, 47] },
  amber: { name: "Bernstein", rgb: [210, 151, 58] },
};

export function applyEyeColor(pixels, color) {
  const pigment = EYE_COLORS[color].rgb;
  const luma = (x, y) => {
    const i = (y * 120 + x) * 4;
    return (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
  };
  for (const expectedX of [39, 81]) {
    let best = -Infinity;
    let center;
    for (let y = 43; y <= 69; y++) {
      for (let x = expectedX - 14; x <= expectedX + 14; x++) {
        const dark = luma(x, y);
        const surrounding = (luma(x - 4, y) + luma(x + 4, y) + luma(x, y - 3) + luma(x, y + 3)) / 4;
        const score = surrounding - dark - 0.09 * (x - expectedX) ** 2 - 0.12 * (y - 55) ** 2;
        if (score > best) {
          best = score;
          center = [x, y];
        }
      }
    }
    if (best < 10) continue;
    const [cx, cy] = center;
    for (let y = cy - 4; y <= cy + 4; y++) {
      for (let x = cx - 5; x <= cx + 5; x++) {
        const distance = Math.hypot((x - cx) / 5.5, (y - cy) / 4);
        const brightness = luma(x, y);
        const feather = Math.min(1, Math.max(0, (1 - distance) * 3));
        const strength = feather * Math.min(0.85, Math.max(0, (brightness - 20) / 70)) *
          Math.min(1, Math.max(0, (245 - brightness) / 55));
        const i = (y * 120 + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          pixels[i + channel] = pixels[i + channel] * (1 - strength) +
            pigment[channel] * (0.5 + brightness / 260) * strength;
        }
      }
    }
  }
}

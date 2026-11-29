export function initialNoise(seed, count) {
  let state = (seed >>> 0) || 0x6d2b79f5;
  function uniform() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) + 0.5) / 4294967296;
  }

  const pixels = new Float32Array(count);
  for (let index = 0; index < pixels.length; index += 2) {
    const radius = Math.sqrt(-2 * Math.log(uniform()));
    const angle = 2 * Math.PI * uniform();
    pixels[index] = radius * Math.cos(angle);
    pixels[index + 1] = radius * Math.sin(angle);
  }
  return pixels;
}

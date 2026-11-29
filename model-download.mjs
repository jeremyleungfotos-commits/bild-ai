/** Read model weights with byte-accurate download progress. */
export async function readModel(response, bytes, onProgress) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error("Ungültige Modellgrösse.");
  if (!response.body) {
    const data = await response.arrayBuffer();
    if (data.byteLength !== bytes) throw new Error("Die Modelldatei ist unvollständig.");
    onProgress(bytes);
    return data;
  }

  const buffer = new Uint8Array(bytes);
  const reader = response.body.getReader();
  let offset = 0;
  let reported = -1;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes) throw new Error("Die Modelldatei ist grösser als erwartet.");
      buffer.set(value, offset);
      offset += value.length;
      const percent = Math.floor(offset * 100 / bytes);
      if (percent !== reported) {
        reported = percent;
        onProgress(offset);
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes) throw new Error("Die Modelldatei ist unvollständig.");
  return buffer.buffer;
}

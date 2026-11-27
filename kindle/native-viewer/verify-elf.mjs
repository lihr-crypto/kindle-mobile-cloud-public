// Validate the actual linked ELF, rather than trusting the compiler target.
export function verifyNativeLayout(data) {
  if (data.length < 52 || data.subarray(0, 4).toString('hex') !== '7f454c46' || data[4] !== 1 || data[5] !== 1 || data.readUInt16LE(18) !== 40) throw Error('Expected ARM32 little-endian ELF');
  const start = data.readUInt32LE(28), size = data.readUInt16LE(42), count = data.readUInt16LE(44);
  if (size !== 32 || !count || start + size * count > data.length) throw Error('Invalid ELF program headers');
  const tags = new Map();
  for (let i = 0; i < count; i++) {
    const header = start + i * size;
    if (data.readUInt32LE(header) !== 2) continue;
    const offset = data.readUInt32LE(header + 4), bytes = data.readUInt32LE(header + 16);
    if (bytes % 8 || offset + bytes > data.length) throw Error('Invalid ELF dynamic table');
    for (let p = offset; p < offset + bytes; p += 8) {
      const tag = data.readUInt32LE(p); if (!tag) break;
      tags.set(tag, data.readUInt32LE(p + 4));
    }
  }
  // DT_REL, DT_RELSZ, DT_RELENT, DT_JMPREL, DT_PLTRELSZ, DT_PLTREL.
  if (!tags.get(17) || !tags.get(18) || tags.get(19) !== 8 || !tags.get(23) || !tags.get(2) || tags.get(20) !== 17) throw Error('Missing ARM REL relocation metadata');
  if (tags.get(17) + tags.get(18) !== tags.get(23)) throw Error('Kindle glibc 2.20 requires contiguous DT_REL and DT_JMPREL');
  return {rel: tags.get(17), relBytes: tags.get(18), plt: tags.get(23), pltBytes: tags.get(2)};
}

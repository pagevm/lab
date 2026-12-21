// Supported GGML block layouts [name, elements, bytes].
const layouts = new Map([
  [0, ["F32", 1, 4]], [1, ["F16", 1, 2]], [30, ["BF16", 1, 2]],
  [2, ["Q4_0", 32, 18]], [6, ["Q5_0", 32, 22]], [8, ["Q8_0", 32, 34]],
  [12, ["Q4_K", 256, 144]], [14, ["Q6_K", 256, 210]],
]);
export const LIMIT = 768 * 1024 ** 2;
const error = () => { throw new Error("Niepełny lub nieobsługiwany GGUF v3."); };

export async function inspect(file) {
  if (file.size > LIMIT) throw new Error("Limit tego pilotażu to 768 MiB. Wybierz mniejszy model.");
  const view = new DataView(await file.slice(0, 16 * 1024 ** 2).arrayBuffer());
  let cursor = 0;
  function take(n) {
    if (!Number.isSafeInteger(n) || n < 0 || cursor + n > view.byteLength) error();
    cursor += n;
    return cursor - n;
  }
  const u32 = () => view.getUint32(take(4), true);
  function u64() {
    const n = Number(view.getBigUint64(take(8), true));
    if (!Number.isSafeInteger(n)) error();
    return n;
  }
  const decoder = new TextDecoder("utf-8", {fatal:true});
  function str() {
    const size = u64();
    if (size > 4096) error();
    return decoder.decode(new Uint8Array(view.buffer, take(size), size));
  }
  if (u32() !== 0x46554747 || u32() !== 3) error();
  const count = u64(), pairs = u64();
  if (!count || count > 32768 || pairs > 32768) error();
  const widths = [1,1,2,2,4,4,4,1,0,0,8,8,8];
  function skip(type, n) {
    if (n > 4000000) error();
    if (type === 8) {
      for (let i=0; i<n; i++) take(u64());
    } else if (widths[type]) take(n * widths[type]);
    else error();
  }
  let alignment = 32, name = "GGUF", architecture = "", decisionType = "";
  for (let i=0; i<pairs; i++) {
    const key = str(), type = u32();
    if (type === 8 && key === "general.name") name = str().slice(0,80);
    else if (type === 8 && key === "general.architecture") architecture = str().slice(0,40);
    else if (type === 8 && key.endsWith(".decision.type")) decisionType = str().slice(0,40);
    else if (key === "general.alignment" && type === 4) alignment = u32();
    else if (type === 9) skip(u32(), u64());
    else skip(type, 1);
  }
  if (!alignment || alignment > 4096 || (alignment & (alignment - 1))) error();
  const tensors = [], seen = new Set();
  for (let i=0; i<count; i++) {
    const id = str(), rank = u32();
    if (!id || seen.has(id) || !rank || rank > 4) error();
    seen.add(id);
    const shape = Array.from({length:rank}, u64);
    const total = shape.reduce((a,b)=>a*b);
    const type = u32(), offset = u64(), layout = layouts.get(type);
    if (!Number.isSafeInteger(total) || total < 1 || offset % alignment) error();
    if (!layout) throw new Error("Ten wariant GGUF zawiera nieobsługiwany typ tensora (" + type + ").");
    const [format, block, bytes] = layout;
    if (shape[0] % block) error();
    tensors.push({id, shape, total, format, block, bytes, offset});
  }
  let end = Math.ceil(cursor / alignment) * alignment;
  const start = end;
  tensors.sort((a,b)=>a.offset-b.offset);
  for (const t of tensors) {
    t.offset += start;
    if (t.offset < end) error();
    end = t.offset + t.total / t.block * t.bytes;
    if (end > file.size) error();
  }
  return {name, architecture, decisionType, decision: Boolean(decisionType), tensors};
}

function half(n) {
  const sign = n & 32768 ? -1 : 1, exponent = (n>>10)&31, mantissa = n&1023;
  if (exponent === 31) error();
  return sign * (exponent ? (1+mantissa/1024) * 2**(exponent-15) : mantissa*2**-24);
}

// Decode a small contiguous window only. Shapes in GGUF are fastest dimension first.
export async function sample(file, t, page=0) {
  const from = page * 2048;
  if (!Number.isSafeInteger(from) || from < 0 || from >= t.total) error();
  const n = Math.min(2048, t.total-from);
  const pos = t.offset + from / t.block * t.bytes;
  const buf = await file.slice(pos, pos+n/t.block*t.bytes).arrayBuffer();
  const d = new DataView(buf), b = new Uint8Array(buf), tmp = new DataView(new ArrayBuffer(4));
  const result = new Float32Array(n);
  for (let i=0; i<n; i++) {
    const j = i%t.block, p = Math.floor(i/t.block)*t.bytes;
    if (t.format === "F32") result[i] = d.getFloat32(p,true);
    else if (t.format === "BF16") {
      tmp.setUint16(0,d.getUint16(p,true));
      result[i] = tmp.getFloat32(0);
    } else {
      const scale = t.format === "Q6_K" ? 0 : half(d.getUint16(p,true));
      if (t.format === "F16") result[i] = scale;
      if (t.format === "Q8_0") result[i] = scale*d.getInt8(p+2+j);
      if (t.format === "Q4_0" || t.format === "Q5_0") {
        const five = t.format === "Q5_0";
        const low = (b[p+(five?6:2)+j%16] >> (j<16?0:4))&15;
        const high = five ? ((d.getUint32(p+2,true)>>>j)&1)*16 : 0;
        result[i] = scale*(low+high-(five?16:8));
      }
      if (t.format === "Q4_K") {
        const group = j>>5, base = p+4;
        const sc = group<4 ? b[base+group]&63 :
          (b[base+group+4]&15) | ((b[base+group-4]>>6)<<4);
        const min = group<4 ? b[base+group+4]&63 :
          (b[base+group+4]>>4) | ((b[base+group]>>6)<<4);
        const q = (b[p+16+(j>>6)*32+j%32] >> ((group&1)*4))&15;
        result[i] = scale*sc*q-half(d.getUint16(p+2,true))*min;
      }
      if (t.format === "Q6_K") {
        const group = j>>7, part = (j>>5)&3, k = j%32;
        const low = (b[p+group*64+(part%2)*32+k] >> (part<2?0:4))&15;
        const high = (b[p+128+group*32+k]>>(part*2))&3;
        result[i] = half(d.getUint16(p+208,true))*d.getInt8(p+192+(j>>4))*(low+16*high-32);
      }
    }
    if (!Number.isFinite(result[i])) error();
  }
  return result;
}

export function simulate(values, bits) {
  const peak = Math.max(...values.map(Math.abs));
  const step = peak / (2**(bits-1)-1);
  const rounded = !bits || !step ? values : values.map(x=>Math.round(x/step)*step);
  const mse = rounded.reduce((s,x,i)=>s+(x-values[i])**2,0)/values.length;
  return {rounded, peak, error:Math.sqrt(mse)};
}

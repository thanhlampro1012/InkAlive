/**
 * Bộ sinh mã QR Code chuẩn ISO/IEC 18004 thuần TypeScript (Zero-Dependency):
 * - Hỗ trợ Version 1..30, Byte Mode (UTF-8), Error Correction Level L (tới 1,732 byte).
 * - Reed-Solomon GF(256) (đa thức 0x11d), BCH format/version info, tối ưu chọn mask 0..7.
 * - Vẽ trực tiếp ra Canvas 2D hoặc xuất chuỗi SVG sắc nét.
 */

export interface QrMatrix {
  version: number;
  size: number;
  /** Mảng phẳng size*size: 1 = ô đen, 0 = ô trắng */
  modules: Uint8Array;
}

interface VersionSpecL {
  totalCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
}

// Bảng chuẩn ISO/IEC 18004 Table 9 cho ECC Level L (Version 1..30)
const VERSION_SPECS_L: ReadonlyArray<VersionSpecL> = [
  { totalCodewords: 0, ecPerBlock: 0, g1Blocks: 0, g1Data: 0, g2Blocks: 0, g2Data: 0 }, // 0 placeholder
  { totalCodewords: 26, ecPerBlock: 7, g1Blocks: 1, g1Data: 19, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 44, ecPerBlock: 10, g1Blocks: 1, g1Data: 34, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 70, ecPerBlock: 15, g1Blocks: 1, g1Data: 55, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 100, ecPerBlock: 20, g1Blocks: 1, g1Data: 80, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 134, ecPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 172, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 196, ecPerBlock: 20, g1Blocks: 2, g1Data: 78, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 242, ecPerBlock: 24, g1Blocks: 2, g1Data: 97, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 292, ecPerBlock: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 346, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 2, g2Data: 69 },
  { totalCodewords: 404, ecPerBlock: 20, g1Blocks: 4, g1Data: 81, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 466, ecPerBlock: 24, g1Blocks: 2, g1Data: 92, g2Blocks: 2, g2Data: 93 },
  { totalCodewords: 532, ecPerBlock: 26, g1Blocks: 4, g1Data: 107, g2Blocks: 0, g2Data: 0 },
  { totalCodewords: 581, ecPerBlock: 30, g1Blocks: 3, g1Data: 115, g2Blocks: 1, g2Data: 116 },
  { totalCodewords: 655, ecPerBlock: 22, g1Blocks: 5, g1Data: 87, g2Blocks: 1, g2Data: 88 },
  { totalCodewords: 733, ecPerBlock: 24, g1Blocks: 5, g1Data: 98, g2Blocks: 1, g2Data: 99 },
  { totalCodewords: 815, ecPerBlock: 28, g1Blocks: 1, g1Data: 107, g2Blocks: 5, g2Data: 108 },
  { totalCodewords: 901, ecPerBlock: 30, g1Blocks: 5, g1Data: 120, g2Blocks: 1, g2Data: 121 },
  { totalCodewords: 991, ecPerBlock: 28, g1Blocks: 3, g1Data: 113, g2Blocks: 4, g2Data: 114 },
  { totalCodewords: 1085, ecPerBlock: 28, g1Blocks: 3, g1Data: 107, g2Blocks: 5, g2Data: 108 },
  { totalCodewords: 1156, ecPerBlock: 28, g1Blocks: 4, g1Data: 116, g2Blocks: 4, g2Data: 117 },
  { totalCodewords: 1258, ecPerBlock: 28, g1Blocks: 2, g1Data: 111, g2Blocks: 7, g2Data: 112 },
  { totalCodewords: 1364, ecPerBlock: 30, g1Blocks: 4, g1Data: 121, g2Blocks: 5, g2Data: 122 },
  { totalCodewords: 1474, ecPerBlock: 30, g1Blocks: 6, g1Data: 117, g2Blocks: 4, g2Data: 118 },
  { totalCodewords: 1588, ecPerBlock: 26, g1Blocks: 8, g1Data: 106, g2Blocks: 4, g2Data: 107 },
  { totalCodewords: 1706, ecPerBlock: 28, g1Blocks: 10, g1Data: 114, g2Blocks: 2, g2Data: 115 },
  { totalCodewords: 1828, ecPerBlock: 30, g1Blocks: 8, g1Data: 122, g2Blocks: 4, g2Data: 123 },
  { totalCodewords: 1921, ecPerBlock: 30, g1Blocks: 3, g1Data: 117, g2Blocks: 10, g2Data: 118 },
  { totalCodewords: 2051, ecPerBlock: 30, g1Blocks: 7, g1Data: 116, g2Blocks: 7, g2Data: 117 },
  { totalCodewords: 2185, ecPerBlock: 30, g1Blocks: 5, g1Data: 115, g2Blocks: 10, g2Data: 116 }
];

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  const poly = new Uint8Array(degree);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      poly[j] = gfMultiply(poly[j], root);
      if (j + 1 < degree) {
        poly[j] ^= poly[j + 1];
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return poly;
}

function rsRemainder(data: Uint8Array, gen: Uint8Array): Uint8Array {
  const result = new Uint8Array(gen.length);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let j = 0; j < gen.length; j++) {
      result[j] ^= gfMultiply(gen[j], factor);
    }
  }
  return result;
}

function getAlignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result: number[] = [6];
  for (let pos = version * 4 + 10; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function utf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const arr: number[] = [];
  for (let i = 0; i < text.length; i++) {
    arr.push(text.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(arr);
}

function selectVersionForBytes(byteLen: number): number | null {
  for (let v = 1; v < VERSION_SPECS_L.length; v++) {
    const spec = VERSION_SPECS_L[v];
    const dataCapacity = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
    const countBits = v <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + byteLen * 8;
    if (totalBitsNeeded <= dataCapacity * 8) {
      return v;
    }
  }
  return null;
}

function buildDataCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const spec = VERSION_SPECS_L[version];
  const dataCapacity = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bitBuf: number[] = [];

  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte Mode (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = dataCapacity * 8;
  // Terminator (tối đa 4 bit 0)
  pushBits(0, Math.min(4, maxBits - bitBuf.length));
  // Căn chẵn byte
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  const codewords = new Uint8Array(dataCapacity);
  let byteIdx = 0;
  for (let i = 0; i < bitBuf.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bitBuf[i + k];
    codewords[byteIdx++] = b;
  }

  // Pad bytes xen kẽ 0xEC và 0x11
  let padToggle = true;
  while (byteIdx < dataCapacity) {
    codewords[byteIdx++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return codewords;
}

function interleaveWithEcc(dataCodewords: Uint8Array, version: number): Uint8Array {
  const spec = VERSION_SPECS_L[version];
  const gen = rsGeneratorPoly(spec.ecPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let b = 0; b < spec.g1Blocks; b++) {
    const block = dataCodewords.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, gen));
  }
  for (let b = 0; b < spec.g2Blocks; b++) {
    const block = dataCodewords.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, gen));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let outIdx = 0;
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);

  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) {
        out[outIdx++] = dataBlocks[b][i];
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < eccBlocks.length; b++) {
      out[outIdx++] = eccBlocks[b][i];
    }
  }

  return out;
}

function drawFunctionPatterns(version: number, size: number): {
  modules: Uint8Array;
  isFunction: Uint8Array;
} {
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (x: number, y: number, dark: boolean): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = y * size + x;
    modules[idx] = dark ? 1 : 0;
    isFunction[idx] = 1;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // 3 Finder patterns + separators
  const drawFinder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment patterns
  const alignPos = getAlignmentPositions(version);
  for (let i = 0; i < alignPos.length; i++) {
    for (let j = 0; j < alignPos.length; j++) {
      const skip =
        (i === 0 && j === 0) ||
        (i === 0 && j === alignPos.length - 1) ||
        (i === alignPos.length - 1 && j === 0);
      if (skip) continue;
      const cx = alignPos[i];
      const cy = alignPos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }

  // Reserve Format info areas + dark module
  for (let i = 0; i <= 5; i++) setFn(8, i, false);
  setFn(8, 7, false);
  setFn(8, 8, false);
  setFn(7, 8, false);
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, false);
  for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, false);
  for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, false);
  setFn(8, size - 8, true); // Dark module cố định

  // Version info 18-bit BCH (chỉ cho version >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  return { modules, isFunction };
}

function writeFormatBits(modules: Uint8Array, size: number, mask: number): void {
  // ECC Level L = 01 (2 bit), ghép với mask (3 bit)
  const data = (0b01 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const setBit = (x: number, y: number, bitIdx: number): void => {
    modules[y * size + x] = (bits >>> bitIdx) & 1;
  };

  for (let i = 0; i <= 5; i++) setBit(8, i, i);
  setBit(8, 7, 6);
  setBit(8, 8, 7);
  setBit(7, 8, 8);
  for (let i = 9; i < 15; i++) setBit(14 - i, 8, i);

  for (let i = 0; i < 8; i++) setBit(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) setBit(8, size - 15 + i, i);
  modules[(size - 8) * size + 8] = 1;
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function computePenalty(modules: Uint8Array, size: number): number {
  let penalty = 0;

  // Rule 1: 5+ ô cùng màu liên tiếp theo hàng và cột
  for (let y = 0; y < size; y++) {
    let runColor = modules[y * size];
    let runLen = 1;
    for (let x = 1; x < size; x++) {
      const c = modules[y * size + x];
      if (c === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x++) {
    let runColor = modules[x];
    let runLen = 1;
    for (let y = 1; y < size; y++) {
      const c = modules[y * size + x];
      if (c === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }

  // Rule 2: Khối 2x2 cùng màu
  for (let y = 0; y < size - 1; y++) {
    const row0 = y * size;
    const row1 = row0 + size;
    for (let x = 0; x < size - 1; x++) {
      const c = modules[row0 + x];
      if (c === modules[row0 + x + 1] && c === modules[row1 + x] && c === modules[row1 + x + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Tránh mẫu giả Finder Pattern (10111010000 hoặc 00001011101, +40 điểm mỗi lần)
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x <= size - 11; x++) {
      const m0 = modules[row + x];
      const m1 = modules[row + x + 1];
      const m2 = modules[row + x + 2];
      const m3 = modules[row + x + 3];
      const m4 = modules[row + x + 4];
      const m5 = modules[row + x + 5];
      const m6 = modules[row + x + 6];
      const m7 = modules[row + x + 7];
      const m8 = modules[row + x + 8];
      const m9 = modules[row + x + 9];
      const m10 = modules[row + x + 10];
      if (
        (m0 === 1 && m1 === 0 && m2 === 1 && m3 === 1 && m4 === 1 && m5 === 0 && m6 === 1 && m7 === 0 && m8 === 0 && m9 === 0 && m10 === 0) ||
        (m0 === 0 && m1 === 0 && m2 === 0 && m3 === 0 && m4 === 1 && m5 === 0 && m6 === 1 && m7 === 1 && m8 === 1 && m9 === 0 && m10 === 1)
      ) {
        penalty += 40;
      }
    }
  }
  for (let x = 0; x < size; x++) {
    for (let y = 0; y <= size - 11; y++) {
      const m0 = modules[y * size + x];
      const m1 = modules[(y + 1) * size + x];
      const m2 = modules[(y + 2) * size + x];
      const m3 = modules[(y + 3) * size + x];
      const m4 = modules[(y + 4) * size + x];
      const m5 = modules[(y + 5) * size + x];
      const m6 = modules[(y + 6) * size + x];
      const m7 = modules[(y + 7) * size + x];
      const m8 = modules[(y + 8) * size + x];
      const m9 = modules[(y + 9) * size + x];
      const m10 = modules[(y + 10) * size + x];
      if (
        (m0 === 1 && m1 === 0 && m2 === 1 && m3 === 1 && m4 === 1 && m5 === 0 && m6 === 1 && m7 === 0 && m8 === 0 && m9 === 0 && m10 === 0) ||
        (m0 === 0 && m1 === 0 && m2 === 0 && m3 === 0 && m4 === 1 && m5 === 0 && m6 === 1 && m7 === 1 && m8 === 1 && m9 === 0 && m10 === 1)
      ) {
        penalty += 40;
      }
    }
  }

  // Rule 4: Tỷ lệ ô đen gần 50%
  let dark = 0;
  for (let i = 0; i < modules.length; i++) dark += modules[i];
  const k = Math.floor(Math.abs(dark * 20 - modules.length * 10) / modules.length);
  penalty += k * 10;

  return penalty;
}

/**
 * Mã hóa chuỗi URL/văn bản thành ma trận QR Code chuẩn ISO/IEC 18004 (ECC-L, Version 1..30).
 * Trả về `null` nếu dữ liệu vượt quá sức chứa ~1,730 byte.
 */
export function generateQrMatrix(text: string): QrMatrix | null {
  const bytes = utf8Bytes(text);
  const version = selectVersionForBytes(bytes.length);
  if (version === null) return null;

  const size = version * 4 + 17;
  const dataCodewords = buildDataCodewords(bytes, version);
  const fullCodewords = interleaveWithEcc(dataCodewords, version);
  const { modules: baseModules, isFunction } = drawFunctionPatterns(version, size);

  // Ghi luồng bit zigzag từ phải sang trái (bỏ qua cột timing x = 6)
  let bitIdx = 0;
  const totalBits = fullCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const idx = y * size + x;
        if (isFunction[idx]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (fullCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        baseModules[idx] = dark;
      }
    }
  }

  // Chọn mask tối ưu trong 8 mask chuẩn
  let bestPenalty = Infinity;
  let bestModules = baseModules;
  for (let m = 0; m < 8; m++) {
    const trial = baseModules.slice();
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        if (!isFunction[row + x] && maskBit(m, x, y)) {
          trial[row + x] ^= 1;
        }
      }
    }
    writeFormatBits(trial, size, m);
    const p = computePenalty(trial, size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestModules = trial;
    }
  }

  return { version, size, modules: bestModules };
}

/**
 * Vẽ ma trận QR Code ra Canvas 2D với vùng đệm trắng chuẩn (quiet zone = 4 ô)
 * và căn lưới pixel nguyên tuyệt đối (không làm phình/nuốt ô trắng ở các phiên bản v20..v30).
 */
export function drawQrToCanvas(
  qr: QrMatrix,
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  drawSize: number,
  quietZone = 4
): void {
  const totalCells = qr.size + quietZone * 2;
  const intCell = Math.floor(drawSize / totalCells);

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, drawSize, drawSize);
  ctx.fillStyle = '#090d16';

  if (intCell >= 1) {
    // Ưu tiên scale số nguyên căn giữa: tỷ lệ ô đen/trắng 1:1 sắc nét tuyệt đối cho camera điện thoại
    const usedSize = intCell * totalCells;
    const ox = Math.floor(x + (drawSize - usedSize) * 0.5);
    const oy = Math.floor(y + (drawSize - usedSize) * 0.5);
    for (let row = 0; row < qr.size; row++) {
      const rowOff = row * qr.size;
      const py = oy + (row + quietZone) * intCell;
      for (let col = 0; col < qr.size; col++) {
        if (qr.modules[rowOff + col]) {
          ctx.fillRect(ox + (col + quietZone) * intCell, py, intCell, intCell);
        }
      }
    }
  } else {
    // Dự phòng khi drawSize < totalCells: dùng Math.round cho cả hai biên để không lấn sang ô trắng
    const cellSize = drawSize / totalCells;
    for (let row = 0; row < qr.size; row++) {
      const rowOff = row * qr.size;
      const py = Math.round(y + (row + quietZone) * cellSize);
      const ph = Math.max(1, Math.round(y + (row + quietZone + 1) * cellSize) - py);
      for (let col = 0; col < qr.size; col++) {
        if (qr.modules[rowOff + col]) {
          const px = Math.round(x + (col + quietZone) * cellSize);
          const pw = Math.max(1, Math.round(x + (col + quietZone + 1) * cellSize) - px);
          ctx.fillRect(px, py, pw, ph);
        }
      }
    }
  }
  ctx.restore();
}

// SVGA 2.0 Binary Protobuf Parts Inspector, Replacer, Remover & Ordered Rebuilder

export interface SvgaSpriteRecord {
  uid: string;
  imageKey: string;
  matteKey?: string;
  frameCount: number;
  visibleFrameCount: number;
  hasVectorShapes: boolean;
  rawFrameMessages: Uint8Array[];
  extraFields: Array<{fieldNumber: number; wireType: number; rawBytes: Uint8Array}>;
}

export interface SvgaAudioRecord {
  audioKey: string;
  startFrame: number;
  endFrame: number;
  startTime: number;
  totalTime: number;
  rawBytes: Uint8Array;
}

export interface SvgaImageAsset {
  key: string;
  bytes: Uint8Array;
  kind: 'image' | 'audio' | 'unknown';
  mimeType: string;
  width?: number;
  height?: number;
  previewUrl?: string;
}

export interface SvgaEditableMovie {
  version: string;
  params: {
    viewBoxWidth: number;
    viewBoxHeight: number;
    fps: number;
    frames: number;
    rawBytes: Uint8Array;
  };
  images: Map<string, SvgaImageAsset>;
  sprites: SvgaSpriteRecord[];
  audios: SvgaAudioRecord[];
  extraTopFields: Uint8Array[];
}

export interface SvgaPartListItem {
  spriteIndex: number;
  uid: string;
  imageKey: string;
  matteKey?: string;
  asset?: SvgaImageAsset;
  frameCount: number;
  visibleFrameCount: number;
  hasVectorShapes: boolean;
}

// ============================================================================
// Binary & Protobuf Helpers
// ============================================================================

function concatUint8(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function pbTag(fieldNumber: number, wireType: number): Uint8Array {
  return new Uint8Array(encodeVarint((fieldNumber << 3) | wireType));
}

function pbBytes(fieldNumber: number, data: Uint8Array): Uint8Array {
  const tag = pbTag(fieldNumber, 2);
  const len = new Uint8Array(encodeVarint(data.length));
  return concatUint8([tag, len, data]);
}

function pbString(fieldNumber: number, value: string): Uint8Array {
  return pbBytes(fieldNumber, new TextEncoder().encode(value));
}

function pbFloat(fieldNumber: number, num: number): Uint8Array {
  const tag = pbTag(fieldNumber, 5);
  const out = new Uint8Array(tag.length + 4);
  out.set(tag, 0);
  new DataView(out.buffer).setFloat32(tag.length, num, true);
  return out;
}

function pbInt32(fieldNumber: number, num: number): Uint8Array {
  return concatUint8([pbTag(fieldNumber, 0), new Uint8Array(encodeVarint(num))]);
}

interface ProtoFieldSlice {
  fieldNumber: number;
  wireType: number;
  valueBytes: Uint8Array;
  rawFieldBytes: Uint8Array;
  varintValue?: number;
  floatValue?: number;
}

function readProtoFields(buf: Uint8Array): ProtoFieldSlice[] {
  const fields: ProtoFieldSlice[] = [];
  let pos = 0;
  const readVarint = (): number => {
    let val = 0;
    let shift = 0;
    while (pos < buf.length) {
      const b = buf[pos++];
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return val >>> 0;
      shift += 7;
      if (shift > 35) break;
    }
    return val >>> 0;
  };

  while (pos < buf.length) {
    const fieldStart = pos;
    const tag = readVarint();
    if (tag === 0) break;
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x7;

    if (wireType === 0) {
      const varintValue = readVarint();
      fields.push({
        fieldNumber,
        wireType,
        valueBytes: buf.subarray(fieldStart, pos),
        rawFieldBytes: buf.subarray(fieldStart, pos),
        varintValue,
      });
    } else if (wireType === 1) {
      const end = Math.min(buf.length, pos + 8);
      const valueBytes = buf.subarray(pos, end);
      pos = end;
      fields.push({
        fieldNumber,
        wireType,
        valueBytes,
        rawFieldBytes: buf.subarray(fieldStart, pos),
      });
    } else if (wireType === 2) {
      const len = readVarint();
      const end = Math.min(buf.length, pos + len);
      const valueBytes = buf.subarray(pos, end);
      pos = end;
      fields.push({
        fieldNumber,
        wireType,
        valueBytes,
        rawFieldBytes: buf.subarray(fieldStart, pos),
      });
    } else if (wireType === 5) {
      const end = Math.min(buf.length, pos + 4);
      const valueBytes = buf.subarray(pos, end);
      const floatValue =
        valueBytes.length === 4
          ? new DataView(valueBytes.buffer, valueBytes.byteOffset, 4).getFloat32(0, true)
          : 0;
      pos = end;
      fields.push({
        fieldNumber,
        wireType,
        valueBytes,
        rawFieldBytes: buf.subarray(fieldStart, pos),
        floatValue,
      });
    } else {
      break;
    }
  }
  return fields;
}

// ============================================================================
// Zlib Inflate & Deflate (Browser native + Node zlib fallback)
// ============================================================================

async function inflateSvgaBytes(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length >= 2 && raw[0] === 0x50 && raw[1] === 0x4b) {
    throw new Error('هذا الملف بصيغة SVGA 1.x (ZIP). يرجى تحويله أولاً إلى SVGA 2.0 من تبويب التحويل.');
  }

  if (typeof DecompressionStream !== 'undefined') {
    for (const algo of ['deflate', 'deflate-raw'] as const) {
      try {
        const ds = new DecompressionStream(algo);
        const readPromise = new Response(ds.readable).arrayBuffer();
        const writer = ds.writable.getWriter();
        const CHUNK = 131072;
        const writeAll = (async () => {
          for (let offset = 0; offset < raw.length; offset += CHUNK) {
            const end = Math.min(raw.length, offset + CHUNK);
            const copy = new Uint8Array(end - offset);
            copy.set(raw.subarray(offset, end));
            await writer.write(copy);
          }
          await writer.close();
        })();
        const [, outBuf] = await Promise.all([writeAll, readPromise]);
        if (outBuf.byteLength > 0) return new Uint8Array(outBuf);
      } catch {
        // Try next or server fallback
      }
    }
  }

  // Fallback to server zlib.inflateSync
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const res = await fetch('/api/studio/svga/inflate', {
    method: 'POST',
    headers: {'Content-Type': 'application/octet-stream'},
    body: copy,
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(errJson.error || 'تعذر فك ضغط ملف SVGA 2.0');
  }
  return new Uint8Array(await res.arrayBuffer());
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  let p = 0;
  out[p++] = 0x78;
  out[p++] = 0x01;
  let offset = 0;
  for (let b = 0; b < numBlocks; b += 1) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    out[p++] = b === numBlocks - 1 ? 1 : 0;
    out[p++] = len & 0xff;
    out[p++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[p++] = nlen & 0xff;
    out[p++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), p);
      p += len;
      offset += len;
    }
  }
  const adler = adler32(raw);
  out[p++] = (adler >>> 24) & 0xff;
  out[p++] = (adler >>> 16) & 0xff;
  out[p++] = (adler >>> 8) & 0xff;
  out[p++] = adler & 0xff;
  return out;
}

async function deflateSvgaBytes(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      const readPromise = new Response(cs.readable).arrayBuffer();
      const writer = cs.writable.getWriter();
      const CHUNK = 131072;
      const writeAll = (async () => {
        for (let offset = 0; offset < raw.length; offset += CHUNK) {
          const end = Math.min(raw.length, offset + CHUNK);
          const slice = new Uint8Array(end - offset);
          slice.set(raw.subarray(offset, end));
          await writer.write(slice);
        }
        await writer.close();
      })();
      const [, buf] = await Promise.all([writeAll, readPromise]);
      if (buf.byteLength > 0) return new Uint8Array(buf);
    } catch {
      // Fallback to zlib store
    }
  }
  return zlibStore(raw);
}

// ============================================================================
// Image & Audio Asset Inspection
// ============================================================================

function inspectAssetBytes(key: string, bytes: Uint8Array, audioKeys: Set<string>): SvgaImageAsset {
  if (audioKeys.has(key)) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      key,
      bytes,
      kind: 'audio',
      mimeType: 'audio/mpeg',
      previewUrl: URL.createObjectURL(new Blob([copy], {type: 'audio/mpeg'})),
    };
  }

  // PNG
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = dv.getUint32(16);
    const height = dv.getUint32(20);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      key,
      bytes,
      kind: 'image',
      mimeType: 'image/png',
      width,
      height,
      previewUrl: URL.createObjectURL(new Blob([copy], {type: 'image/png'})),
    };
  }

  // JPEG
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      key,
      bytes,
      kind: 'image',
      mimeType: 'image/jpeg',
      previewUrl: URL.createObjectURL(new Blob([copy], {type: 'image/jpeg'})),
    };
  }

  // WebP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      key,
      bytes,
      kind: 'image',
      mimeType: 'image/webp',
      previewUrl: URL.createObjectURL(new Blob([copy], {type: 'image/webp'})),
    };
  }

  // MP3 / ID3 / AAC audio fallback
  if (
    (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      key,
      bytes,
      kind: 'audio',
      mimeType: 'audio/mpeg',
      previewUrl: URL.createObjectURL(new Blob([copy], {type: 'audio/mpeg'})),
    };
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    key,
    bytes,
    kind: 'image',
    mimeType: 'image/png',
    previewUrl: URL.createObjectURL(new Blob([copy], {type: 'image/png'})),
  };
}

// ============================================================================
// Parse & Rebuild SVGA 2.0 Archive
// ============================================================================

export async function parseSvgaMovieFromBytes(compressedBytes: Uint8Array): Promise<SvgaEditableMovie> {
  const inflated = await inflateSvgaBytes(compressedBytes);
  const topFields = readProtoFields(inflated);
  const decoder = new TextDecoder('utf-8', {fatal: false});

  let version = '2.0';
  let params = {
    viewBoxWidth: 360,
    viewBoxHeight: 360,
    fps: 20,
    frames: 1,
    rawBytes: new Uint8Array(0),
  };

  const rawImages = new Map<string, Uint8Array>();
  const sprites: SvgaSpriteRecord[] = [];
  const audios: SvgaAudioRecord[] = [];
  const audioKeys = new Set<string>();
  const extraTopFields: Uint8Array[] = [];

  for (const field of topFields) {
    if (field.fieldNumber === 1 && field.wireType === 2) {
      version = decoder.decode(field.valueBytes) || '2.0';
    } else if (field.fieldNumber === 2 && field.wireType === 2) {
      const pFields = readProtoFields(field.valueBytes);
      let vw = 360;
      let vh = 360;
      let fps = 20;
      let frames = 1;
      for (const pf of pFields) {
        if (pf.fieldNumber === 1 && pf.floatValue !== undefined) vw = pf.floatValue;
        else if (pf.fieldNumber === 2 && pf.floatValue !== undefined) vh = pf.floatValue;
        else if (pf.fieldNumber === 3 && pf.varintValue !== undefined) fps = pf.varintValue;
        else if (pf.fieldNumber === 4 && pf.varintValue !== undefined) frames = pf.varintValue;
      }
      params = {
        viewBoxWidth: vw,
        viewBoxHeight: vh,
        fps: Math.max(1, fps),
        frames: Math.max(1, frames),
        rawBytes: new Uint8Array(field.valueBytes),
      };
    } else if (field.fieldNumber === 3 && field.wireType === 2) {
      const entryFields = readProtoFields(field.valueBytes);
      let key = '';
      let data = new Uint8Array(0);
      for (const ef of entryFields) {
        if (ef.fieldNumber === 1 && ef.wireType === 2) key = decoder.decode(ef.valueBytes);
        else if (ef.fieldNumber === 2 && ef.wireType === 2) data = new Uint8Array(ef.valueBytes);
      }
      if (key) rawImages.set(key, data);
    } else if (field.fieldNumber === 4 && field.wireType === 2) {
      const sFields = readProtoFields(field.valueBytes);
      let imageKey = '';
      let matteKey: string | undefined;
      const rawFrameMessages: Uint8Array[] = [];
      const extraFields: SvgaSpriteRecord['extraFields'] = [];
      let visibleFrameCount = 0;
      let hasVectorShapes = false;

      for (const sf of sFields) {
        if (sf.fieldNumber === 1 && sf.wireType === 2) {
          imageKey = decoder.decode(sf.valueBytes);
        } else if (sf.fieldNumber === 2 && sf.wireType === 2) {
          const frameCopy = new Uint8Array(sf.valueBytes);
          rawFrameMessages.push(frameCopy);
          const ff = readProtoFields(frameCopy);
          let alpha = 0;
          for (const item of ff) {
            if (item.fieldNumber === 1 && item.floatValue !== undefined) alpha = item.floatValue;
            if (item.fieldNumber === 5) hasVectorShapes = true;
          }
          if (alpha > 0.001) visibleFrameCount += 1;
        } else if (sf.fieldNumber === 3 && sf.wireType === 2) {
          matteKey = decoder.decode(sf.valueBytes);
        } else {
          extraFields.push({
            fieldNumber: sf.fieldNumber,
            wireType: sf.wireType,
            rawBytes: new Uint8Array(sf.rawFieldBytes),
          });
        }
      }

      sprites.push({
        uid: `sp-${sprites.length}-${Math.random().toString(36).slice(2, 7)}`,
        imageKey,
        matteKey,
        frameCount: rawFrameMessages.length,
        visibleFrameCount,
        hasVectorShapes,
        rawFrameMessages,
        extraFields,
      });
    } else if (field.fieldNumber === 5 && field.wireType === 2) {
      const aFields = readProtoFields(field.valueBytes);
      let audioKey = '';
      let startFrame = 0;
      let endFrame = 0;
      let startTime = 0;
      let totalTime = 0;
      for (const af of aFields) {
        if (af.fieldNumber === 1 && af.wireType === 2) audioKey = decoder.decode(af.valueBytes);
        else if (af.fieldNumber === 2 && af.varintValue !== undefined) startFrame = af.varintValue;
        else if (af.fieldNumber === 3 && af.varintValue !== undefined) endFrame = af.varintValue;
        else if (af.fieldNumber === 4 && af.varintValue !== undefined) startTime = af.varintValue;
        else if (af.fieldNumber === 5 && af.varintValue !== undefined) totalTime = af.varintValue;
      }
      if (audioKey) audioKeys.add(audioKey);
      audios.push({
        audioKey,
        startFrame,
        endFrame,
        startTime,
        totalTime,
        rawBytes: new Uint8Array(field.valueBytes),
      });
    } else {
      extraTopFields.push(new Uint8Array(field.rawFieldBytes));
    }
  }

  const images = new Map<string, SvgaImageAsset>();
  for (const [key, bytes] of rawImages.entries()) {
    images.set(key, inspectAssetBytes(key, bytes, audioKeys));
  }

  return {
    version: version || '2.0',
    params,
    images,
    sprites,
    audios,
    extraTopFields,
  };
}

export function getOrderedSvgaParts(movie: SvgaEditableMovie): SvgaPartListItem[] {
  return movie.sprites.map((sp, idx) => ({
    spriteIndex: idx,
    uid: sp.uid,
    imageKey: sp.imageKey,
    matteKey: sp.matteKey,
    asset: sp.imageKey ? movie.images.get(sp.imageKey) : undefined,
    frameCount: sp.frameCount,
    visibleFrameCount: sp.visibleFrameCount,
    hasVectorShapes: sp.hasVectorShapes,
  }));
}

export function disposeSvgaMovieUrls(movie: SvgaEditableMovie | null | undefined): void {
  if (!movie) return;
  for (const asset of movie.images.values()) {
    if (asset.previewUrl) {
      try {
        URL.revokeObjectURL(asset.previewUrl);
      } catch {
        // Ignore revoke error
      }
    }
  }
}

export async function replaceSvgaPartImage(
  movie: SvgaEditableMovie,
  imageKey: string,
  file: File,
  fitToOriginalSize = true,
): Promise<SvgaEditableMovie> {
  const existing = movie.images.get(imageKey);
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('تعذر قراءة الصورة البديلة'));
      img.src = imgUrl;
    });

    const targetW =
      fitToOriginalSize && existing?.width && existing.width > 0
        ? existing.width
        : Math.max(2, img.naturalWidth || 128);
    const targetH =
      fitToOriginalSize && existing?.height && existing.height > 0
        ? existing.height
        : Math.max(2, img.naturalHeight || 128);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, targetW, targetH);

    // Contain inside target dimensions while preserving aspect ratio cleanly
    const scale = Math.min(targetW / Math.max(1, img.naturalWidth), targetH / Math.max(1, img.naturalHeight));
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const dx = (targetW - drawW) / 2;
    const dy = (targetH - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('تعذر تحويل الصورة إلى PNG'))),
        'image/png',
      );
    });
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    const previewUrl = URL.createObjectURL(new Blob([copy], {type: 'image/png'}));

    const nextImages = new Map(movie.images);
    nextImages.set(imageKey, {
      key: imageKey,
      bytes: pngBytes,
      kind: 'image',
      mimeType: 'image/png',
      width: targetW,
      height: targetH,
      previewUrl,
    });

    return {
      ...movie,
      images: nextImages,
    };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export function deleteSvgaSpritePart(
  movie: SvgaEditableMovie,
  spriteUid: string,
): SvgaEditableMovie {
  const nextSprites = movie.sprites.filter((s) => s.uid !== spriteUid);
  const activeKeys = new Set<string>();
  for (const s of nextSprites) {
    if (s.imageKey) activeKeys.add(s.imageKey);
    if (s.matteKey) activeKeys.add(s.matteKey);
  }
  for (const a of movie.audios) {
    if (a.audioKey) activeKeys.add(a.audioKey);
  }
  const nextImages = new Map<string, SvgaImageAsset>();
  for (const [k, asset] of movie.images.entries()) {
    if (activeKeys.has(k)) {
      nextImages.set(k, asset);
    }
  }
  return {
    ...movie,
    sprites: nextSprites,
    images: nextImages,
  };
}

export function moveSvgaSpritePart(
  movie: SvgaEditableMovie,
  spriteUid: string,
  direction: 'up' | 'down',
): SvgaEditableMovie {
  const idx = movie.sprites.findIndex((s) => s.uid === spriteUid);
  if (idx === -1) return movie;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= movie.sprites.length) return movie;
  const nextSprites = [...movie.sprites];
  const temp = nextSprites[idx];
  nextSprites[idx] = nextSprites[swapIdx];
  nextSprites[swapIdx] = temp;
  return {
    ...movie,
    sprites: nextSprites,
  };
}

export async function buildOrderedSvgaArchive(movie: SvgaEditableMovie): Promise<{
  bytes: Uint8Array;
  blob: Blob;
}> {
  const chunks: Uint8Array[] = [];

  // Field 1: version ("2.0")
  chunks.push(pbString(1, movie.version || '2.0'));

  // Field 2: params (MovieParams)
  const paramsBytes =
    movie.params.rawBytes.length > 0
      ? movie.params.rawBytes
      : concatUint8([
          pbFloat(1, movie.params.viewBoxWidth),
          pbFloat(2, movie.params.viewBoxHeight),
          pbInt32(3, movie.params.fps),
          pbInt32(4, movie.params.frames),
        ]);
  chunks.push(pbBytes(2, paramsBytes));

  // Field 3: images — emitted strictly in ordered layer sequence (sprites first, then matteKeys, then audios)
  const emittedKeys = new Set<string>();
  const orderedKeys: string[] = [];
  for (const sp of movie.sprites) {
    if (sp.imageKey && movie.images.has(sp.imageKey) && !emittedKeys.has(sp.imageKey)) {
      emittedKeys.add(sp.imageKey);
      orderedKeys.push(sp.imageKey);
    }
    if (sp.matteKey && movie.images.has(sp.matteKey) && !emittedKeys.has(sp.matteKey)) {
      emittedKeys.add(sp.matteKey);
      orderedKeys.push(sp.matteKey);
    }
  }
  for (const a of movie.audios) {
    if (a.audioKey && movie.images.has(a.audioKey) && !emittedKeys.has(a.audioKey)) {
      emittedKeys.add(a.audioKey);
      orderedKeys.push(a.audioKey);
    }
  }

  for (const key of orderedKeys) {
    const asset = movie.images.get(key);
    if (!asset) continue;
    chunks.push(pbBytes(3, concatUint8([pbString(1, key), pbBytes(2, asset.bytes)])));
  }

  // Field 4: sprites — emitted in exact ordered layer stack
  for (const sp of movie.sprites) {
    const spParts: Uint8Array[] = [];
    if (sp.imageKey) spParts.push(pbString(1, sp.imageKey));
    for (const frameBytes of sp.rawFrameMessages) {
      spParts.push(pbBytes(2, frameBytes));
    }
    if (sp.matteKey) spParts.push(pbString(3, sp.matteKey));
    for (const extra of sp.extraFields) {
      spParts.push(extra.rawBytes);
    }
    chunks.push(pbBytes(4, concatUint8(spParts)));
  }

  // Field 5: audios
  for (const audio of movie.audios) {
    chunks.push(pbBytes(5, audio.rawBytes));
  }

  // Preserve any extra top-level unknown fields
  for (const extra of movie.extraTopFields) {
    chunks.push(extra);
  }

  const rawMovie = concatUint8(chunks);
  const svgaBytes = await deflateSvgaBytes(rawMovie);
  const copy = new Uint8Array(svgaBytes.byteLength);
  copy.set(svgaBytes);
  return {
    bytes: svgaBytes,
    blob: new Blob([copy], {type: 'application/octet-stream'}),
  };
}

import {spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'public', 'gifts-manifest.json');
const COVERS_DIR = path.resolve(ROOT_DIR, 'public', 'covers');

interface ManifestItem {
  id: string;
  file: string;
  duration?: number;
  coverTime?: number;
}

function runFfmpeg(args: string[], inputBuf?: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    try {
      const proc = spawn('ffmpeg', args, {stdio: ['pipe', 'pipe', 'ignore']});
      const chunks: Buffer[] = [];
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve(null);
        }
      }, 12000);

      proc.stdout.on('data', (d: Buffer) => chunks.push(d));
      proc.on('error', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null);
      });

      if (inputBuf) {
        proc.stdin.on('error', () => {});
        proc.stdin.end(inputBuf);
      } else {
        proc.stdin.end();
      }
    } catch {
      resolve(null);
    }
  });
}

async function measureBrightPct(webpBuf: Buffer): Promise<number> {
  const raw = await runFfmpeg(
    ['-v', 'error', '-f', 'webp_pipe', '-i', 'pipe:0', '-vf', 'scale=16:16', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    webpBuf,
  );
  if (!raw || raw.length < 3) return 0;
  const total = Math.floor(raw.length / 3);
  let bright = 0;
  for (let i = 0; i < total * 3; i += 3) {
    const lum = 0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2];
    if (lum > 18) bright += 1;
  }
  return Math.round((bright / total) * 100);
}

async function generateOne(item: ManifestItem): Promise<{id: string; ok: boolean; bytes: number; brightPct: number}> {
  const outPath = path.resolve(COVERS_DIR, `${item.id}.webp`);
  if (fs.existsSync(outPath)) {
    const st = fs.statSync(outPath);
    if (st.size >= 1800) {
      return {id: item.id, ok: true, bytes: st.size, brightPct: 99};
    }
  }

  let webp: Buffer | null = null;
  let brightPct = 0;

  // Fast path: 384 KB Range fetch -> extract frame 0 if no custom coverTime
  if (!item.coverTime || item.coverTime <= 0) {
    for (let attempt = 0; attempt < 2 && !webp; attempt += 1) {
      try {
        const res = await fetch(item.file, {
          headers: {'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-393215'},
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok || res.status === 206) {
          const headBuf = Buffer.from(await res.arrayBuffer());
          if (headBuf.length > 1024) {
            const candidate = await runFfmpeg(
              [
                '-y',
                '-v',
                'error',
                '-i',
                'pipe:0',
                '-frames:v',
                '1',
                '-vf',
                'scale=200:-2',
                '-c:v',
                'libwebp',
                '-quality',
                '68',
                '-f',
                'webp',
                'pipe:1',
              ],
              headBuf,
            );
            if (candidate && candidate.length >= 400) {
              brightPct = await measureBrightPct(candidate);
              if (brightPct >= 5) {
                webp = candidate;
              }
            }
          }
        }
      } catch {
        // retry or fall through
      }
    }
  }

  // Midpoint / custom coverTime fallback over HTTP Range
  if (!webp) {
    const dur = Number(item.duration || 0);
    const seekTime =
      item.coverTime && item.coverTime > 0
        ? item.coverTime
        : dur > 0.6
          ? Number(Math.min(1.5, Math.max(0.35, dur * 0.42)).toFixed(2))
          : 0.4;
    for (const t of [seekTime, 0.2]) {
      const candidate = await runFfmpeg([
        '-y',
        '-v',
        'error',
        '-ss',
        String(t),
        '-i',
        item.file,
        '-frames:v',
        '1',
        '-vf',
        'scale=200:-2',
        '-c:v',
        'libwebp',
        '-quality',
        '68',
        '-f',
        'webp',
        'pipe:1',
      ]);
      if (candidate && candidate.length >= 400) {
        const bp = await measureBrightPct(candidate);
        if (!webp || bp > brightPct) {
          webp = candidate;
          brightPct = bp;
        }
        if (bp >= 5) break;
      }
    }
  }

  if (!webp || webp.length < 400) {
    return {id: item.id, ok: false, bytes: 0, brightPct: 0};
  }

  fs.writeFileSync(outPath, webp);
  return {id: item.id, ok: true, bytes: webp.length, brightPct};
}

async function main() {
  fs.mkdirSync(COVERS_DIR, {recursive: true});
  const items = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as ManifestItem[];
  // Process newest first so top showcase items complete immediately
  const ordered = [...items].reverse();

  const CONCURRENCY = 16;
  let cursor = 0;
  let okCount = 0;
  let failCount = 0;
  let darkCount = 0;
  let totalBytes = 0;
  const startedAt = Date.now();

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= ordered.length) return;
      const res = await generateOne(ordered[idx]);
      if (res.ok) {
        okCount += 1;
        totalBytes += res.bytes;
        if (res.brightPct < 5) darkCount += 1;
      } else {
        failCount += 1;
        console.error('FAILED:', res.id);
      }
      const done = okCount + failCount;
      if (done % 100 === 0 || done === ordered.length) {
        console.log(
          `Progress ${done}/${ordered.length} (ok=${okCount}, fail=${failCount}, dark=${darkCount}, ${(totalBytes / (1024 * 1024)).toFixed(2)} MB, ${Math.round((Date.now() - startedAt) / 1000)}s)`,
        );
      }
    }
  }

  await Promise.all(Array.from({length: CONCURRENCY}, () => worker()));
  console.log('DONE:', {total: ordered.length, okCount, failCount, darkCount, totalBytes});
  if (failCount > 0) process.exitCode = 1;
}

main();

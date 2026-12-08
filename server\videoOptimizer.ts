import {execFile, spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import {promisify} from 'util';

const execFileAsync = promisify(execFile);

export interface VideoProbeInfo {
  duration: number;
  width: number;
  height: number;
  bitrate: number;
  size: number;
  hasAudio: boolean;
}

export interface VideoOptimizationResult {
  originalSize: number;
  optimizedSize: number;
  savedBytes: number;
  savedPercent: number;
  ssim: number | null;
  profileUsed: 'ultra-light' | 'high-detail-guard' | 'faststart-remux' | 'passthrough';
  duration: number;
  width: number;
  height: number;
}

function runProcess(
  cmd: string,
  args: string[],
  timeoutMs = 120000,
): Promise<{stdout: string; stderr: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve({stdout, stderr});
        } else {
          reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-400)}`));
        }
      }
    });
  });
}

export async function probeMp4(filePathOrUrl: string): Promise<VideoProbeInfo> {
  try {
    const isRemote = /^https?:\/\//i.test(filePathOrUrl);
    const args = ['-v', 'error'];
    if (isRemote) {
      args.push('-user_agent', 'Mozilla/5.0', '-rw_timeout', '10000000');
    }
    args.push(
      '-show_entries',
      'format=duration,bit_rate,size',
      '-show_entries',
      'stream=codec_type,width,height',
      '-of',
      'json',
      filePathOrUrl,
    );
    const {stdout} = await execFileAsync('ffprobe', args, {timeout: isRemote ? 12000 : 20000});
    const parsed = JSON.parse(stdout) as {
      format?: {duration?: string; bit_rate?: string; size?: string};
      streams?: Array<{codec_type?: string; width?: number; height?: number}>;
    };
    const videoStream = (parsed.streams || []).find((s) => s.codec_type === 'video');
    const hasAudio = (parsed.streams || []).some((s) => s.codec_type === 'audio');
    const duration = Number(parsed.format?.duration || 0);
    const bitrate = Number(parsed.format?.bit_rate || 0);
    const size = Number(parsed.format?.size || 0);
    return {
      duration: Number.isFinite(duration) ? Number(duration.toFixed(2)) : 0,
      width: Number(videoStream?.width || 0),
      height: Number(videoStream?.height || 0),
      bitrate: Number.isFinite(bitrate) ? bitrate : 0,
      size: Number.isFinite(size) ? Math.round(size) : 0,
      hasAudio,
    };
  } catch {
    return {duration: 0, width: 0, height: 0, bitrate: 0, size: 0, hasAudio: false};
  }
}

async function measureSsim(encodedPath: string, originalPath: string): Promise<number | null> {
  try {
    const {stderr} = await runProcess(
      'ffmpeg',
      [
        '-i',
        encodedPath,
        '-i',
        originalPath,
        '-lavfi',
        '[1:v][0:v]scale2ref=flags=bicubic[ref][dist];[dist][ref]ssim',
        '-f',
        'null',
        '-',
      ],
      90000,
    );
    const match = stderr.match(/All:([0-9.]+)/);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? Number(value.toFixed(4)) : null;
  } catch {
    return null;
  }
}

function buildEncodeArgs(
  inputPath: string,
  outputPath: string,
  options: {
    crf: number;
    maxrate: string;
    bufsize: string;
    hasAudio: boolean;
    maxHeight?: number;
    audioBitrate?: string;
  },
): string[] {
  const maxH = options.maxHeight ?? 720;
  // Cap height while keeping original dimensions if <= maxH and always forcing even width/height
  const scaleFilter = `scale='if(gt(ih,${maxH}),trunc(iw*${maxH}/ih/2)*2,trunc(iw/2)*2)':'if(gt(ih,${maxH}),${maxH},trunc(ih/2)*2)'`;

  const args = [
    '-y',
    '-i',
    inputPath,
    '-vf',
    scaleFilter,
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.0',
    '-preset',
    'slow',
    '-crf',
    String(options.crf),
    '-maxrate',
    options.maxrate,
    '-bufsize',
    options.bufsize,
    '-aq-mode',
    '2',
    '-aq-strength',
    '1.1',
    '-bf',
    '4',
    '-refs',
    '4',
    '-g',
    '60',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  ];

  if (options.hasAudio) {
    args.push('-c:a', 'aac', '-b:a', options.audioBitrate ?? '48k', '-ac', '1', '-ar', '44100');
  } else {
    args.push('-an');
  }

  args.push(outputPath);
  return args;
}

export interface OptimizeVideoOptions {
  compactMode?: boolean;
}

/**
 * SSIM-Guarded Adaptive Perceptual MP4 Compression Algorithm:
 * - Standard mode: 720p max, CRF 27.5 (max 380k), SSIM guard >= 0.915 -> CRF 25.5 (max 560k)
 * - Compact Project mode: 540p max (native phone mockup density), CRF 27.5 (max 260k, audio 32k),
 *   SSIM guard >= 0.905 -> CRF 25.5 (max 380k), preserving quality with ultra-light project size.
 * - Always enforces Size Guard (<96% of original) and +faststart moov placement.
 */
export async function optimizeMp4WithQualityGuard(
  inputPath: string,
  outputPath: string,
  options: OptimizeVideoOptions = {},
): Promise<VideoOptimizationResult> {
  const compact = Boolean(options.compactMode);
  const originalSize = fs.statSync(inputPath).size;
  const probe = await probeMp4(inputPath);
  const tmpPass1 = `${outputPath}.p1.${Date.now()}.mp4`;
  const tmpPass2 = `${outputPath}.p2.${Date.now()}.mp4`;

  const safeRemove = (p: string) => {
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // Ignore cleanup error
    }
  };

  try {
    const maxHeight = compact ? 540 : 720;
    const audioBitrate = compact ? '32k' : '48k';
    const pass1Crf = compact
      ? 27.5
      : probe.bitrate > 0 && probe.bitrate < 500000
        ? 26
        : 27.5;
    const pass1Maxrate = compact ? '260k' : '380k';
    const pass1Bufsize = compact ? '520k' : '760k';
    const ssimThreshold = compact ? 0.905 : 0.915;

    await runProcess(
      'ffmpeg',
      buildEncodeArgs(inputPath, tmpPass1, {
        crf: pass1Crf,
        maxrate: pass1Maxrate,
        bufsize: pass1Bufsize,
        hasAudio: probe.hasAudio,
        maxHeight,
        audioBitrate,
      }),
      180000,
    );

    let chosenPath = tmpPass1;
    let profileUsed: VideoOptimizationResult['profileUsed'] = 'ultra-light';
    let ssim = await measureSsim(tmpPass1, inputPath);

    // Quality Guard: upgrade high-motion particle/fire videos if SSIM drops below threshold
    if (ssim !== null && ssim < ssimThreshold) {
      await runProcess(
        'ffmpeg',
        buildEncodeArgs(inputPath, tmpPass2, {
          crf: 25.5,
          maxrate: compact ? '380k' : '560k',
          bufsize: compact ? '760k' : '1120k',
          hasAudio: probe.hasAudio,
          maxHeight,
          audioBitrate,
        }),
        180000,
      );
      const ssim2 = await measureSsim(tmpPass2, inputPath);
      if (ssim2 === null || ssim2 > ssim) {
        chosenPath = tmpPass2;
        ssim = ssim2;
        profileUsed = 'high-detail-guard';
      }
    }

    const encodedSize = fs.statSync(chosenPath).size;

    // Size Guard: only accept re-encode if it meaningfully reduces file size (<96%)
    if (encodedSize < originalSize * 0.96) {
      fs.renameSync(chosenPath, outputPath);
      safeRemove(tmpPass1);
      safeRemove(tmpPass2);

      const finalProbe = await probeMp4(outputPath);
      const savedBytes = Math.max(0, originalSize - encodedSize);
      return {
        originalSize,
        optimizedSize: encodedSize,
        savedBytes,
        savedPercent: Number(((savedBytes / originalSize) * 100).toFixed(1)),
        ssim,
        profileUsed,
        duration: finalProbe.duration || probe.duration,
        width: finalProbe.width || probe.width,
        height: finalProbe.height || probe.height,
      };
    }

    // Otherwise remux original cleanly with +faststart for instant web streaming
    safeRemove(tmpPass1);
    safeRemove(tmpPass2);
    if (inputPath !== outputPath) {
      await runProcess(
        'ffmpeg',
        ['-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', outputPath],
        60000,
      );
    }
    const remuxSize = fs.statSync(outputPath).size;
    const savedBytes = Math.max(0, originalSize - remuxSize);
    return {
      originalSize,
      optimizedSize: remuxSize,
      savedBytes,
      savedPercent: Number(((savedBytes / originalSize) * 100).toFixed(1)),
      ssim: 1,
      profileUsed: 'faststart-remux',
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
    };
  } catch {
    safeRemove(tmpPass1);
    safeRemove(tmpPass2);
    if (inputPath !== outputPath) {
      fs.copyFileSync(inputPath, outputPath);
    }
    return {
      originalSize,
      optimizedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      ssim: null,
      profileUsed: 'passthrough',
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
    };
  }
}

export async function compressThumbnailJpeg(thumbPath: string): Promise<{
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
}> {
  const originalSize = fs.existsSync(thumbPath) ? fs.statSync(thumbPath).size : 0;
  if (originalSize <= 2 * 1024) {
    return {originalSize, compressedSize: originalSize, savedBytes: 0};
  }
  const tmpOut = `${thumbPath}.${process.pid}.${Date.now()}.tmp.jpg`;
  try {
    let encoded = false;
    try {
      await runProcess(
        'convert',
        [
          thumbPath,
          '-resize',
          'x200>',
          '-strip',
          '-interlace',
          'Plane',
          '-sampling-factor',
          '4:2:0',
          '-define',
          'jpeg:optimize-coding=true',
          '-quality',
          '63',
          tmpOut,
        ],
        30000,
      );
      encoded = fs.existsSync(tmpOut);
    } catch {
      encoded = false;
    }

    if (!encoded) {
      await runProcess(
        'ffmpeg',
        [
          '-y',
          '-i',
          thumbPath,
          '-vf',
          'scale=-2:200',
          '-q:v',
          '8',
          '-map_metadata',
          '-1',
          tmpOut,
        ],
        30000,
      );
    }

    if (fs.existsSync(tmpOut)) {
      const nextSize = fs.statSync(tmpOut).size;
      if (nextSize > 512 && nextSize < originalSize * 0.94) {
        fs.renameSync(tmpOut, thumbPath);
        return {
          originalSize,
          compressedSize: nextSize,
          savedBytes: originalSize - nextSize,
        };
      }
      fs.unlinkSync(tmpOut);
    }
  } catch {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // Ignore cleanup error
    }
  }
  return {originalSize, compressedSize: originalSize, savedBytes: 0};
}

export async function extractThumbnailWithFfmpeg(
  videoPathOrUrl: string,
  thumbOutputPath: string,
  durationHint = 0,
): Promise<boolean> {
  try {
    fs.mkdirSync(path.dirname(thumbOutputPath), {recursive: true});
    const isRemote = /^https?:\/\//i.test(videoPathOrUrl);
    const duration =
      durationHint > 0 ? durationHint : (await probeMp4(videoPathOrUrl)).duration;
    const seekTime =
      duration > 2.0
        ? Math.min(Math.max(duration * 0.45, 2.2), 5.0)
        : duration > 0.6
          ? duration * 0.45
          : 0.15;
    const args = ['-y'];
    if (isRemote) {
      args.push('-user_agent', 'Mozilla/5.0', '-rw_timeout', '12000000');
    }
    args.push(
      '-ss',
      seekTime.toFixed(2),
      '-i',
      videoPathOrUrl,
      '-vframes',
      '1',
      '-vf',
      'scale=-2:360',
      '-q:v',
      '6',
      thumbOutputPath,
    );
    await runProcess('ffmpeg', args, isRemote ? 16000 : 30000);
    return fs.existsSync(thumbOutputPath) && fs.statSync(thumbOutputPath).size > 512;
  } catch {
    return false;
  }
}

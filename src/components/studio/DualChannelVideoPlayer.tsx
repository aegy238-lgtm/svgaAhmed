import {useEffect, useRef, useState} from 'react';
import type {
  DualChannelBoxMeta,
  DualChannelLayout,
  StudioEffectItem,
} from '../../utils/effectFormats';
import {resolveRemoteEffectProxyUrl} from '../../utils/effectFormats';

export type DualChannelInspectMode = 'composite' | 'side-by-side' | 'rgb' | 'alpha';

interface DualChannelVideoPlayerProps {
  item: StudioEffectItem;
  playing: boolean;
  loop: boolean;
  muted: boolean;
  volume?: number;
  speed: number;
  inspectMode: DualChannelInspectMode;
  layoutOverride: DualChannelLayout;
  seekRequest?: {progress: number; token: number} | null;
  restartToken?: number;
  onProgress?: (progress: number) => void;
  onTelemetry?: (meta: {width: number; height: number; durationSec: number}) => void;
  onError?: (msg: string) => void;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// u_mode: 0=composite, 1=side-by-side raw, 2=rgb only, 3=alpha matte
const FRAG_SRC = `
precision mediump float;
uniform sampler2D u_tex;
uniform vec4 u_rgbRect;
uniform vec4 u_alphaRect;
uniform int u_mode;
varying vec2 v_uv;

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  if (u_mode == 1) {
    gl_FragColor = texture2D(u_tex, uv);
    return;
  }
  vec2 rgbUv = vec2(
    u_rgbRect.x + uv.x * u_rgbRect.z,
    u_rgbRect.y + uv.y * u_rgbRect.w
  );
  vec2 alphaUv = vec2(
    u_alphaRect.x + uv.x * u_alphaRect.z,
    u_alphaRect.y + uv.y * u_alphaRect.w
  );
  vec3 rgb = texture2D(u_tex, rgbUv).rgb;
  vec3 aSample = texture2D(u_tex, alphaUv).rgb;
  float alpha = dot(aSample, vec3(0.299, 0.587, 0.114));

  if (u_mode == 2) {
    gl_FragColor = vec4(rgb, 1.0);
  } else if (u_mode == 3) {
    gl_FragColor = vec4(vec3(alpha), 1.0);
  } else {
    gl_FragColor = vec4(rgb, alpha);
  }
}
`;

function computeNormRects(
  videoW: number,
  videoH: number,
  layout: DualChannelLayout,
  boxMeta?: DualChannelBoxMeta | null,
): {
  rgbRect: [number, number, number, number];
  alphaRect: [number, number, number, number];
  outW: number;
  outH: number;
} {
  const safeW = Math.max(2, videoW);
  const safeH = Math.max(2, videoH);

  if (layout === 'auto' && boxMeta) {
    const bw = Math.max(2, boxMeta.videoWidth || safeW);
    const bh = Math.max(2, boxMeta.videoHeight || safeH);
    const [rx, ry, rw, rh] = boxMeta.rgbFrame;
    const [ax, ay, aw, ah] = boxMeta.alphaFrame;
    return {
      rgbRect: [rx / bw, ry / bh, rw / bw, rh / bh],
      alphaRect: [ax / bw, ay / bh, aw / bw, ah / bh],
      outW: Math.max(2, boxMeta.renderWidth || rw),
      outH: Math.max(2, boxMeta.renderHeight || rh),
    };
  }

  const effective =
    layout === 'auto' ? (safeW >= safeH ? 'rgb-left' : 'rgb-top') : layout;

  if (effective === 'alpha-left') {
    return {
      rgbRect: [0.5, 0, 0.5, 1],
      alphaRect: [0, 0, 0.5, 1],
      outW: Math.round(safeW / 2),
      outH: safeH,
    };
  }
  if (effective === 'rgb-top') {
    return {
      rgbRect: [0, 0, 1, 0.5],
      alphaRect: [0, 0.5, 1, 0.5],
      outW: safeW,
      outH: Math.round(safeH / 2),
    };
  }
  if (effective === 'alpha-top') {
    return {
      rgbRect: [0, 0.5, 1, 0.5],
      alphaRect: [0, 0, 1, 0.5],
      outW: safeW,
      outH: Math.round(safeH / 2),
    };
  }
  // rgb-left default
  return {
    rgbRect: [0, 0, 0.5, 1],
    alphaRect: [0.5, 0, 0.5, 1],
    outW: Math.round(safeW / 2),
    outH: safeH,
  };
}

export function DualChannelVideoPlayer({
  item,
  playing,
  loop,
  muted,
  volume = 1,
  speed,
  inspectMode,
  layoutOverride,
  seekRequest,
  restartToken = 0,
  onProgress,
  onTelemetry,
  onError,
}: DualChannelVideoPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(!item.isBuiltInDemo);

  const playingRef = useRef(playing);
  const inspectModeRef = useRef(inspectMode);
  const layoutRef = useRef(layoutOverride);
  const speedRef = useRef(speed);
  playingRef.current = playing;
  inspectModeRef.current = inspectMode;
  layoutRef.current = layoutOverride;
  speedRef.current = speed;

  const onProgressRef = useRef(onProgress);
  const onTelemetryRef = useRef(onTelemetry);
  const onErrorRef = useRef(onError);
  onProgressRef.current = onProgress;
  onTelemetryRef.current = onTelemetry;
  onErrorRef.current = onError;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setErrMsg(null);
    setLoading(!item.isBuiltInDemo);

    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: true,
    });
    if (!gl) {
      setErrMsg('متصفحك لا يدعم WebGL لدمج قناة الشفافية');
      setLoading(false);
      return;
    }

    const compileShader = (type: number, source: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const uTex = gl.getUniformLocation(prog, 'u_tex');
    const uRgbRect = gl.getUniformLocation(prog, 'u_rgbRect');
    const uAlphaRect = gl.getUniformLocation(prog, 'u_alphaRect');
    const uMode = gl.getUniformLocation(prog, 'u_mode');

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    let rafId: number | null = null;
    let cancelled = false;
    let videoEl: HTMLVideoElement | null = null;

    // Built-in offscreen demo source for VAP / YYEVA / Dual-Channel
    const demoSource = item.isBuiltInDemo ? document.createElement('canvas') : null;
    const demoCtx = demoSource ? demoSource.getContext('2d') : null;
    if (demoSource) {
      demoSource.width = 720;
      demoSource.height = 360;
    }

    let demoProgress = 0;
    let lastTime = performance.now();

    const drawDemoDualFrame = (t: number) => {
      if (!demoSource || !demoCtx) return;
      const w = 360;
      const h = 360;
      const angle = t * Math.PI * 2;
      demoCtx.clearRect(0, 0, 720, 360);

      // Left half: RGB background black + glowing gift aura
      demoCtx.fillStyle = '#000000';
      demoCtx.fillRect(0, 0, 720, 360);

      const drawScene = (offsetX: number, isMask: boolean) => {
        demoCtx.save();
        demoCtx.translate(offsetX + w / 2, h / 2);

        // Glowing halo
        const halo = demoCtx.createRadialGradient(0, 0, 12, 0, 0, 140);
        if (isMask) {
          halo.addColorStop(0, 'rgba(255,255,255,0.98)');
          halo.addColorStop(0.55, 'rgba(210,210,210,0.65)');
          halo.addColorStop(1, 'rgba(0,0,0,0)');
        } else {
          halo.addColorStop(0, 'rgba(94,234,212,1)');
          halo.addColorStop(0.55, 'rgba(16,185,129,0.9)');
          halo.addColorStop(1, 'rgba(5,15,25,0)');
        }
        demoCtx.fillStyle = halo;
        demoCtx.beginPath();
        demoCtx.arc(0, 0, 138, 0, Math.PI * 2);
        demoCtx.fill();

        // Orbiting orbs
        for (let i = 0; i < 6; i += 1) {
          const a = angle + (i * Math.PI) / 3;
          const ox = Math.cos(a) * 104;
          const oy = Math.sin(a) * 104;
          demoCtx.fillStyle = isMask
            ? '#FFFFFF'
            : i % 2 === 0
              ? '#FBBF24'
              : '#5EEAD4';
          demoCtx.beginPath();
          demoCtx.arc(ox, oy, 11 + 3 * Math.sin(angle * 2 + i), 0, Math.PI * 2);
          demoCtx.fill();
        }

        // Rotating diamond core
        demoCtx.save();
        demoCtx.rotate(angle);
        demoCtx.fillStyle = isMask ? '#FFFFFF' : '#FDE68A';
        demoCtx.beginPath();
        demoCtx.moveTo(0, -56);
        demoCtx.lineTo(44, 0);
        demoCtx.lineTo(0, 56);
        demoCtx.lineTo(-44, 0);
        demoCtx.closePath();
        demoCtx.fill();
        demoCtx.restore();

        // Label badge
        demoCtx.font = '700 22px Outfit, sans-serif';
        demoCtx.textAlign = 'center';
        demoCtx.textBaseline = 'middle';
        demoCtx.fillStyle = isMask ? '#FFFFFF' : '#04120F';
        demoCtx.fillText(
          item.format === 'vap'
            ? 'VAP'
            : item.format === 'yyeva'
              ? 'YYEVA'
              : 'DUAL',
          0,
          0,
        );

        demoCtx.restore();
      };

      drawScene(0, false);
      drawScene(360, true);
    };

    if (!item.isBuiltInDemo && item.url) {
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.playsInline = true;
      video.muted = muted;
      video.volume = Math.max(0, Math.min(1, volume));
      video.loop = loop;
      video.playbackRate = speed;
      video.preload = 'auto';
      video.src = resolveRemoteEffectProxyUrl(item.url);
      videoEl = video;
      videoRef.current = video;

      video.addEventListener('loadedmetadata', () => {
        if (cancelled) return;
        setLoading(false);
        const rects = computeNormRects(
          video.videoWidth,
          video.videoHeight,
          layoutRef.current,
          item.dualBoxMeta,
        );
        onTelemetryRef.current?.({
          width: rects.outW,
          height: rects.outH,
          durationSec: Number((video.duration || 0).toFixed(2)),
          });
        if (playingRef.current) {
          void video.play().catch(() => {});
        }
      });

      video.addEventListener('error', () => {
        if (cancelled) return;
        setLoading(false);
        const msg = 'تعذر تحميل الفيديو أو دمج قنوات WebGL';
        setErrMsg(msg);
        onErrorRef.current?.(msg);
      });
    }

    const renderLoop = (now: number) => {
      if (cancelled) return;
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      let source: TexImageSource | null = null;
      let srcW = 720;
      let srcH = 360;

      if (demoSource) {
        if (playingRef.current) {
          demoProgress = (demoProgress + (dt * speedRef.current) / 3) % 1;
          onProgressRef.current?.(demoProgress);
        }
        drawDemoDualFrame(demoProgress);
        source = demoSource;
      } else if (videoEl && videoEl.readyState >= 2) {
        source = videoEl;
        srcW = videoEl.videoWidth || 720;
        srcH = videoEl.videoHeight || 360;
        if (videoEl.duration > 0) {
          onProgressRef.current?.(videoEl.currentTime / videoEl.duration);
        }
      }

      if (source) {
        const rects = computeNormRects(srcW, srcH, layoutRef.current, item.dualBoxMeta);
        const modeInt =
          inspectModeRef.current === 'side-by-side'
            ? 1
            : inspectModeRef.current === 'rgb'
              ? 2
              : inspectModeRef.current === 'alpha'
                ? 3
                : 0;

        const targetW = modeInt === 1 ? srcW : rects.outW;
        const targetH = modeInt === 1 ? srcH : rects.outH;
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

        gl.uniform1i(uTex, 0);
        gl.uniform4f(uRgbRect, ...rects.rgbRect);
        gl.uniform4f(uAlphaRect, ...rects.alphaRect);
        gl.uniform1i(uMode, modeInt);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (videoEl) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (videoRef.current === videoEl) {
        videoRef.current = null;
      }
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [item.id, restartToken]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    v.volume = Math.max(0, Math.min(1, volume));
  }, [muted, volume]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.loop = loop;
  }, [loop]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [playing]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !seekRequest || !v.duration) return;
    v.currentTime = Math.max(0, Math.min(v.duration, seekRequest.progress * v.duration));
  }, [seekRequest]);

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full w-auto h-auto object-contain select-none"
      />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45">
          <div className="w-8 h-8 rounded-full border-2 border-[#2DD4BF]/30 border-t-[#2DD4BF] animate-spin" />
        </div>
      )}
      {errMsg && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-black/70">
          <p className="text-xs font-semibold text-rose-300 max-w-xs">{errMsg}</p>
        </div>
      )}
    </div>
  );
}

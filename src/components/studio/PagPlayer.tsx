import {PAGInit, types as pagTypes} from 'libpag';
import {useEffect, useRef, useState} from 'react';
import type {StudioEffectItem} from '../../utils/effectFormats';
import {resolveRemoteEffectProxyUrl} from '../../utils/effectFormats';

let pagModulePromise: Promise<pagTypes.PAG> | null = null;

function getPagModule(): Promise<pagTypes.PAG> {
  if (!pagModulePromise) {
    pagModulePromise = PAGInit({
      locateFile: () => '/wasm/libpag.wasm',
    }).catch((err) => {
      pagModulePromise = null;
      throw err;
    });
  }
  return pagModulePromise;
}

export interface PagTelemetry {
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  numTexts: number;
  numImages: number;
  numVideos: number;
  hasAudio?: boolean;
  audioBlob?: Blob;
}

interface PagPlayerProps {
  item: StudioEffectItem;
  playing: boolean;
  loop: boolean;
  seekRequest?: {progress: number; token: number} | null;
  restartToken?: number;
  onProgress?: (progress: number) => void;
  onTelemetry?: (meta: PagTelemetry) => void;
  onError?: (msg: string) => void;
}

export function PagPlayer({
  item,
  playing,
  loop,
  seekRequest,
  restartToken = 0,
  onProgress,
  onTelemetry,
  onError,
}: PagPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<InstanceType<pagTypes.PAG['PAGView']> | null>(null);
  const pagFileRef = useRef<InstanceType<pagTypes.PAG['PAGComposition']> | null>(null);
  const demoRafRef = useRef<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const playingRef = useRef(playing);
  const loopRef = useRef(loop);
  playingRef.current = playing;
  loopRef.current = loop;

  const onProgressRef = useRef(onProgress);
  const onTelemetryRef = useRef(onTelemetry);
  const onErrorRef = useRef(onError);
  onProgressRef.current = onProgress;
  onTelemetryRef.current = onTelemetry;
  onErrorRef.current = onError;

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;

    setLoading(true);
    setErrMsg(null);

    const setup = async () => {
      try {
        const PAG = await getPagModule();
        if (cancelled) return;

        // Built-in live WASM Composition demo when user inspects PAG tab without uploading a .pag file yet
        if (item.isBuiltInDemo) {
          const width = 400;
          const height = 400;
          canvas.width = width;
          canvas.height = height;

          const comp = PAG.PAGComposition.make(width, height);
          const off = document.createElement('canvas');
          off.width = width;
          off.height = height;
          const octx = off.getContext('2d');
          const imgLayer = PAG.PAGImageLayer.make(width, height, 2_000_000);
          comp.addLayer(imgLayer);

          const pagView = await PAG.PAGView.init(comp, canvas, {
            useScale: false,
            firstFrame: true,
          });
          if (cancelled || !pagView) {
            comp.destroy();
            imgLayer.destroy();
            return;
          }

          pagFileRef.current = comp;
          viewRef.current = pagView;
          onTelemetryRef.current?.({
            width,
            height,
            durationSec: 2,
            fps: 30,
            numTexts: 1,
            numImages: 1,
            numVideos: 0,
          });
          setLoading(false);

          let startTs = performance.now();
          let currentProg = 0;

          const drawDemoFrame = async (now: number) => {
            if (cancelled) return;
            if (octx && playingRef.current) {
              const elapsed = ((now - startTs) / 2000) % 1;
              currentProg = elapsed;
              const angle = elapsed * Math.PI * 2;
              octx.clearRect(0, 0, width, height);
              octx.save();
              octx.translate(width / 2, height / 2);

              // Outer rotating emerald ring
              octx.save();
              octx.rotate(angle);
              const grad = octx.createLinearGradient(-130, -130, 130, 130);
              grad.addColorStop(0, '#5EEAD4');
              grad.addColorStop(0.5, '#2DD4BF');
              grad.addColorStop(1, '#10B981');
              octx.strokeStyle = grad;
              octx.lineWidth = 10;
              octx.setLineDash([72, 26]);
              octx.beginPath();
              octx.arc(0, 0, 124, 0, Math.PI * 2);
              octx.stroke();
              octx.restore();

              // Inner gold orbit
              octx.save();
              octx.rotate(-angle * 1.5);
              octx.strokeStyle = '#FBBF24';
              octx.lineWidth = 5;
              octx.setLineDash([40, 20]);
              octx.beginPath();
              octx.arc(0, 0, 86, 0, Math.PI * 2);
              octx.stroke();
              octx.restore();

              // Glowing PAG badge center
              const pulse = 1 + 0.08 * Math.sin(angle * 2);
              octx.scale(pulse, pulse);
              octx.fillStyle = 'rgba(45, 212, 191, 0.16)';
              octx.beginPath();
              octx.arc(0, 0, 56, 0, Math.PI * 2);
              octx.fill();

              octx.font = '700 32px Outfit, sans-serif';
              octx.textAlign = 'center';
              octx.textBaseline = 'middle';
              octx.fillStyle = '#F8FAFC';
              octx.fillText('PAG', 0, -4);
              octx.font = '600 12px monospace';
              octx.fillStyle = '#5EEAD4';
              octx.fillText('WASM · WebGL', 0, 22);
              octx.restore();

              const pagImg = PAG.PAGImage.fromSource(off);
              imgLayer.replaceImage(pagImg);
              await pagView.flush();
              pagImg.destroy();
              onProgressRef.current?.(currentProg);
            } else {
              startTs = now - currentProg * 2000;
            }
            demoRafRef.current = requestAnimationFrame(drawDemoFrame);
          };
          demoRafRef.current = requestAnimationFrame(drawDemoFrame);
          return;
        }

        // Load real .pag binary from ArrayBuffer, File, or proxied URL
        let buffer = item.arrayBuffer;
        if (!buffer && item.file) {
          buffer = await item.file.arrayBuffer();
        } else if (!buffer && item.url) {
          const fetchUrl = resolveRemoteEffectProxyUrl(item.url);
          const res = await fetch(fetchUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          buffer = await res.arrayBuffer();
        }
        if (!buffer || cancelled) return;

        const pagFile = await PAG.PAGFile.load(buffer);
        if (cancelled) {
          pagFile.destroy();
          return;
        }

        const w = Math.max(1, pagFile.width());
        const h = Math.max(1, pagFile.height());
        canvas.width = w;
        canvas.height = h;

        const pagView = await PAG.PAGView.init(pagFile, canvas, {
          useScale: false,
          firstFrame: true,
        });
        if (cancelled || !pagView) {
          pagFile.destroy();
          return;
        }

        pagView.setRepeatCount(loopRef.current ? 0 : 1);
        pagFileRef.current = pagFile;
        viewRef.current = pagView;

        const pagAudioRaw = pagFile.audioBytes();
        const hasAudio = Boolean(pagAudioRaw && pagAudioRaw.length > 0);
        const audioBlob = hasAudio
          ? new Blob([new Uint8Array(pagAudioRaw!)], {type: 'audio/mp4'})
          : undefined;

        onTelemetryRef.current?.({
          width: w,
          height: h,
          durationSec: Number((pagFile.duration() / 1_000_000).toFixed(2)),
          fps: pagFile.frameRate(),
          numTexts: pagFile.numTexts(),
          numImages: pagFile.numImages(),
          numVideos: pagFile.numVideos(),
          hasAudio,
          audioBlob,
        });

        pagView.addListener('onAnimationUpdate', (v) => {
          onProgressRef.current?.(v.getProgress());
        });

        setLoading(false);
        if (playingRef.current) {
          await pagView.play();
        } else {
          await pagView.flush();
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'تعذر تشغيل ملف PAG';
          setErrMsg(msg);
          setLoading(false);
          onErrorRef.current?.(msg);
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
      if (demoRafRef.current !== null) {
        cancelAnimationFrame(demoRafRef.current);
        demoRafRef.current = null;
      }
      if (viewRef.current) {
        try {
          viewRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
        viewRef.current = null;
      }
      if (pagFileRef.current) {
        try {
          pagFileRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
        pagFileRef.current = null;
      }
    };
  }, [item.id, restartToken]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || item.isBuiltInDemo) return;
    view.setRepeatCount(loop ? 0 : 1);
  }, [loop, item.isBuiltInDemo]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || item.isBuiltInDemo) return;
    if (playing) {
      void view.play();
    } else {
      view.pause();
    }
  }, [playing, item.isBuiltInDemo]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !seekRequest || item.isBuiltInDemo) return;
    view.setProgress(Math.max(0, Math.min(1, seekRequest.progress)));
    void view.flush();
  }, [seekRequest, item.isBuiltInDemo]);

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full w-auto h-auto object-contain select-none"
      />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 backdrop-blur-xs">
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

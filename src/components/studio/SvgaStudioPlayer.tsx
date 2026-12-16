import {useEffect, useRef, useState} from 'react';
import * as SvgaNamespace from 'svgaplayerweb';
import type {Player as SvgaPlayerType, VideoEntity} from 'svgaplayerweb';
import type {StudioEffectItem} from '../../utils/effectFormats';
import {resolveRemoteEffectProxyUrl} from '../../utils/effectFormats';

type SvgaModule = {
  Parser: new () => {
    load: (
      url: string,
      success: (videoItem: VideoEntity) => void,
      failure?: (err: Error) => void,
    ) => void;
  };
  Player: new (container: HTMLDivElement) => SvgaPlayerType;
};

function resolveSvgaModule(): SvgaModule {
  const ns = SvgaNamespace as unknown as SvgaModule & {default?: SvgaModule};
  if (ns?.Parser && ns?.Player) return ns;
  if (ns?.default?.Parser && ns?.default?.Player) return ns.default;
  const winSvga =
    typeof window !== 'undefined'
      ? (window as unknown as {SVGA?: SvgaModule}).SVGA
      : undefined;
  if (winSvga?.Parser && winSvga?.Player) return winSvga;
  throw new Error('SVGA player module unavailable');
}

interface SvgaStudioPlayerProps {
  item: StudioEffectItem;
  playing: boolean;
  loop: boolean;
  seekRequest?: {progress: number; token: number} | null;
  restartToken?: number;
  onProgress?: (progress: number) => void;
  onTelemetry?: (meta: {
    width: number;
    height: number;
    fps: number;
    framesCount: number;
    durationSec: number;
    hasAudio?: boolean;
  }) => void;
  onError?: (msg: string) => void;
}

export function SvgaStudioPlayer({
  item,
  playing,
  loop,
  seekRequest,
  restartToken = 0,
  onProgress,
  onTelemetry,
  onError,
}: SvgaStudioPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<SvgaPlayerType | null>(null);
  const entityRef = useRef<VideoEntity | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const playingRef = useRef(playing);
  const loopRef = useRef(loop);
  const progressRef = useRef(0);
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
    const container = containerRef.current;
    if (!container) return;

    setLoading(true);
    setErrMsg(null);
    progressRef.current = 0;
    container.innerHTML = '';

    const loadEntity = async () => {
      try {
        const {Parser, Player} = resolveSvgaModule();
        let targetUrl: string | undefined;
        let createdBlobUrl: string | null = null;

        if (item.arrayBuffer && item.arrayBuffer.byteLength > 0) {
          createdBlobUrl = URL.createObjectURL(
            new Blob([item.arrayBuffer], {type: 'application/octet-stream'}),
          );
          targetUrl = createdBlobUrl;
        } else if (item.file) {
          createdBlobUrl = URL.createObjectURL(item.file);
          targetUrl = createdBlobUrl;
        } else if (item.url) {
          targetUrl = /^https?:\/\//i.test(item.url)
            ? resolveRemoteEffectProxyUrl(item.url)
            : item.url;
        }

        if (!targetUrl) throw new Error('لا يوجد مصدر لملف SVGA');

        const entity = await new Promise<VideoEntity>((resolve, reject) => {
          const parser = new Parser();
          parser.load(
            targetUrl!,
            (videoItem) => resolve(videoItem),
            (err) => reject(err instanceof Error ? err : new Error('تعذر فك حزمة SVGA')),
          );
        });

        if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
        if (cancelled || !containerRef.current) return;

        const player = new Player(containerRef.current);
        player.loops = loopRef.current ? 0 : 1;
        player.clearsAfterStop = false;
        player.setClipsToBounds(true);
        player.setContentMode('AspectFit');
        player.setVideoItem(entity);
        player.onPercentage((pct) => {
          progressRef.current = pct;
          onProgressRef.current?.(pct);
        });

        playerRef.current = player;
        entityRef.current = entity;

        const fps = Number(entity.FPS || 20);
        const framesCount = Number(entity.frames || 1);
        const width = Number(entity.videoSize?.width || 360);
        const height = Number(entity.videoSize?.height || 360);
        const audios = (entity as unknown as {audios?: unknown[]}).audios;
        onTelemetryRef.current?.({
          width,
          height,
          fps,
          framesCount,
          durationSec: fps > 0 ? Number((framesCount / fps).toFixed(2)) : 0,
          hasAudio: Array.isArray(audios) && audios.length > 0,
        });

        if (playingRef.current) {
          player.startAnimation();
        } else {
          player.stepToFrame(0, false);
        }
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'تعذر تشغيل ملف SVGA';
          setErrMsg(msg);
          setLoading(false);
          onErrorRef.current?.(msg);
        }
      }
    };

    void loadEntity();

    let resizeRaf: number | null = null;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
            resizeRaf = requestAnimationFrame(() => {
              const p = playerRef.current;
              if (!p || cancelled) return;
              try {
                p.setContentMode('AspectFit');
                if (!playingRef.current) {
                  p.stepToPercentage(progressRef.current, false);
                }
              } catch {
                // Ignore resize sync errors
              }
            });
          })
        : null;
    ro?.observe(container);

    return () => {
      cancelled = true;
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      ro?.disconnect();
      entityRef.current = null;
      if (playerRef.current) {
        try {
          playerRef.current.stopAnimation(true);
          playerRef.current.clear();
        } catch {
          // Ignore cleanup errors
        }
        playerRef.current = null;
      }
      if (container) container.innerHTML = '';
    };
  }, [item.id, restartToken]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    p.loops = loop ? 0 : 1;
  }, [loop]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    if (playing) {
      p.startAnimation();
    } else {
      p.pauseAnimation();
    }
  }, [playing]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p || !seekRequest) return;
    const clamped = Math.max(0, Math.min(1, seekRequest.progress));
    progressRef.current = clamped;
    p.stepToPercentage(clamped, playing);
  }, [seekRequest, playing]);

  return (
    <div className="relative w-full h-full p-1 sm:p-3 overflow-hidden">
      <div
        ref={containerRef}
        className="w-full h-full overflow-hidden select-none"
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

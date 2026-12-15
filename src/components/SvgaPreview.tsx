import {useEffect, useRef} from 'react';
import * as SvgaNamespace from 'svgaplayerweb';
import type {Player as SvgaPlayerType, VideoEntity} from 'svgaplayerweb';
import type {Gift} from '../types/gift';
import {getSameOriginStreamUrl, isStreamProxyLikelyAvailable} from '../utils/phoneCache';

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
  const winSvga = (typeof window !== 'undefined'
    ? (window as unknown as {SVGA?: SvgaModule}).SVGA
    : undefined);
  if (winSvga?.Parser && winSvga?.Player) return winSvga;
  throw new Error('SVGA player module unavailable');
}

const MAX_SVGA_CACHE = 24;
const svgaEntityCache = new Map<string, VideoEntity>();
const svgaInflightLoads = new Map<string, Promise<VideoEntity>>();

function rememberSvgaEntity(giftId: string, entity: VideoEntity) {
  if (svgaEntityCache.has(giftId)) {
    svgaEntityCache.delete(giftId);
  }
  svgaEntityCache.set(giftId, entity);
  while (svgaEntityCache.size > MAX_SVGA_CACHE) {
    const oldest = svgaEntityCache.keys().next().value;
    if (!oldest) break;
    svgaEntityCache.delete(oldest);
  }
}

function loadSvgaFromUrl(url: string): Promise<VideoEntity> {
  const {Parser} = resolveSvgaModule();
  return new Promise((resolve, reject) => {
    const parser = new Parser();
    parser.load(
      url,
      (videoItem) => resolve(videoItem),
      (err) => reject(err instanceof Error ? err : new Error('Failed to load SVGA')),
    );
  });
}

async function loadSvgaForGift(gift: Gift): Promise<VideoEntity> {
  const cached = svgaEntityCache.get(gift.id);
  if (cached) return cached;

  const inflight = svgaInflightLoads.get(gift.id);
  if (inflight) return inflight;

  const task = (async () => {
    const candidates: string[] = [];
    if (isStreamProxyLikelyAvailable()) {
      candidates.push(getSameOriginStreamUrl(gift.id));
    }
    if (gift.videoUrl) candidates.push(gift.videoUrl);
    if (gift.fallbackVideoUrl) candidates.push(gift.fallbackVideoUrl);

    const unique = Array.from(new Set(candidates.filter(Boolean)));
    let lastError: unknown = null;
    for (const url of unique) {
      try {
        const entity = await loadSvgaFromUrl(url);
        rememberSvgaEntity(gift.id, entity);
        return entity;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('SVGA load failed');
  })();

  svgaInflightLoads.set(gift.id, task);
  try {
    return await task;
  } finally {
    svgaInflightLoads.delete(gift.id);
  }
}

interface SvgaPreviewProps {
  gift: Gift;
  playing: boolean;
  enabled?: boolean;
  contentMode?: 'AspectFill' | 'AspectFit' | 'Fill';
  className?: string;
  onReady?: () => void;
  onError?: () => void;
}

export function SvgaPreview({
  gift,
  playing,
  enabled = true,
  contentMode = 'AspectFill',
  className = 'w-full h-full',
  onReady,
  onError,
}: SvgaPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<SvgaPlayerType | null>(null);
  const entityRef = useRef<VideoEntity | null>(null);
  const playingRef = useRef(playing);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);

  playingRef.current = playing;
  onReadyRef.current = onReady;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let player: SvgaPlayerType | null = null;

    const applyPlaybackState = (activePlayer: SvgaPlayerType, entity: VideoEntity) => {
      if (playingRef.current) {
        activePlayer.startAnimation();
      } else {
        const totalFrames = Math.max(1, Number(entity.frames || 1));
        const coverFrame = Math.min(
          totalFrames - 1,
          Math.max(0, Math.floor(totalFrames * 0.45)),
        );
        activePlayer.stepToFrame(coverFrame, false);
      }
    };

    void loadSvgaForGift(gift)
      .then((entity) => {
        if (cancelled || !containerRef.current) return;
        const {Player} = resolveSvgaModule();
        containerRef.current.innerHTML = '';
        player = new Player(containerRef.current);
        player.loops = 0;
        player.clearsAfterStop = false;
        player.setClipsToBounds(true);
        player.setContentMode(contentMode);
        player.setVideoItem(entity);
        playerRef.current = player;
        entityRef.current = entity;
        applyPlaybackState(player, entity);
        onReadyRef.current?.();
      })
      .catch(() => {
        if (!cancelled) {
          onErrorRef.current?.();
        }
      });

    return () => {
      cancelled = true;
      entityRef.current = null;
      if (player) {
        try {
          player.stopAnimation(true);
          player.clear();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (playerRef.current === player) {
        playerRef.current = null;
      }
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [gift.id, enabled, contentMode]);

  useEffect(() => {
    const player = playerRef.current;
    const entity = entityRef.current;
    if (!player || !entity) return;

    if (playing) {
      player.startAnimation();
    } else {
      const totalFrames = Math.max(1, Number(entity.frames || 1));
      const coverFrame = Math.min(
        totalFrames - 1,
        Math.max(0, Math.floor(totalFrames * 0.45)),
      );
      player.stepToFrame(coverFrame, false);
    }
  }, [playing]);

  return (
    <div
      ref={containerRef}
      className={`${className} pointer-events-none select-none overflow-hidden`}
      aria-hidden="true"
    />
  );
}

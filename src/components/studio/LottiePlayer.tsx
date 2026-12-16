import lottie, {type AnimationItem} from 'lottie-web';
import {useEffect, useRef, useState} from 'react';
import type {StudioEffectItem} from '../../utils/effectFormats';
import {parseLottieMeta, resolveRemoteEffectProxyUrl} from '../../utils/effectFormats';

interface LottiePlayerProps {
  item: StudioEffectItem;
  playing: boolean;
  loop: boolean;
  speed: number;
  seekRequest?: {progress: number; token: number} | null;
  restartToken?: number;
  onProgress?: (progress: number) => void;
  onTelemetry?: (meta: {
    width: number;
    height: number;
    fps: number;
    durationSec: number;
    framesCount: number;
    layersCount: number;
  }) => void;
  onError?: (msg: string) => void;
}

export function LottiePlayer({
  item,
  playing,
  loop,
  speed,
  seekRequest,
  restartToken = 0,
  onProgress,
  onTelemetry,
  onError,
}: LottiePlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<AnimationItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const playingRef = useRef(playing);
  const loopRef = useRef(loop);
  const speedRef = useRef(speed);
  playingRef.current = playing;
  loopRef.current = loop;
  speedRef.current = speed;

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
    container.innerHTML = '';

    const setup = async () => {
      try {
        let data = item.lottieData;
        if (!data && item.file) {
          const text = await item.file.text();
          data = JSON.parse(text) as Record<string, unknown>;
        } else if (!data && item.url) {
          const res = await fetch(resolveRemoteEffectProxyUrl(item.url));
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = (await res.json()) as Record<string, unknown>;
        }
        if (!data || cancelled || !containerRef.current) return;

        const meta = parseLottieMeta(data);
        onTelemetryRef.current?.(meta);

        const anim = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: loopRef.current,
          autoplay: playingRef.current,
          animationData: structuredClone(data),
          rendererSettings: {
            preserveAspectRatio: 'xMidYMid meet',
          },
        });

        anim.setSpeed(speedRef.current);
        anim.addEventListener('enterFrame', () => {
          const total = Math.max(1, anim.totalFrames || 1);
          onProgressRef.current?.(anim.currentFrame / total);
        });

        animRef.current = anim;
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'تعذر قراءة ملف Lottie JSON';
          setErrMsg(msg);
          setLoading(false);
          onErrorRef.current?.(msg);
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
      if (animRef.current) {
        try {
          animRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
        animRef.current = null;
      }
    };
  }, [item.id, restartToken]);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    anim.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    anim.loop = loop;
  }, [loop]);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    if (playing) anim.play();
    else anim.pause();
  }, [playing]);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim || !seekRequest) return;
    const targetFrame = Math.max(
      0,
      Math.min(anim.totalFrames || 1, seekRequest.progress * (anim.totalFrames || 1)),
    );
    if (playing) {
      anim.goToAndPlay(targetFrame, true);
    } else {
      anim.goToAndStop(targetFrame, true);
    }
  }, [seekRequest]);

  return (
    <div className="relative w-full h-full flex items-center justify-center p-4">
      <div ref={containerRef} className="w-full h-full max-w-full max-h-full" />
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

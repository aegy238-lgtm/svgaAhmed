import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {Gift} from '../types/gift';
import {RESOLVED_EMBEDDED_GIFTS} from '../utils/api';
import {
  getCachedVideoBlob,
  getMemoryVideoUrl,
  getSameOriginStreamUrl,
  isStreamProxyLikelyAvailable,
  rememberMemoryVideoUrl,
} from '../utils/phoneCache';

const embeddedVideoById = new Map(
  RESOLVED_EMBEDDED_GIFTS.map((item) => [item.id, item.embeddedVideoUrl]),
);

interface UseResilientVideoOptions {
  gift: Gift | null;
  enabled?: boolean;
}

export function useResilientVideo({gift, enabled = true}: UseResilientVideoOptions) {
  const candidates = useMemo(() => {
    if (!gift) return [];
    const embeddedUrl = embeddedVideoById.get(gift.id);
    const primaryUrl = gift.videoUrl;
    const hasStreamFallback =
      isStreamProxyLikelyAvailable() &&
      Boolean(primaryUrl && /^https?:\/\//i.test(primaryUrl));

    // Direct CDN/source URL first for lowest latency; same-origin proxy as instant automatic fallback
    const list = [
      primaryUrl,
      hasStreamFallback ? getSameOriginStreamUrl(gift.id) : undefined,
      gift.fallbackVideoUrl,
      !primaryUrl ? embeddedUrl : undefined,
    ].filter((u): u is string => Boolean(u && u.trim()));

    return Array.from(new Set(list));
  }, [gift?.id, gift?.videoUrl, gift?.fallbackVideoUrl]);

  const candidatesKey = candidates.join('|');
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(() =>
    gift ? getMemoryVideoUrl(gift.id) : null,
  );
  const [isRecovering, setIsRecovering] = useState(false);
  const [failed, setFailed] = useState(false);
  const blobUrlRef = useRef<string | null>(blobUrl);
  const triedBlobFetchRef = useRef(false);
  const playbackStartedRef = useRef(false);

  useEffect(() => {
    const memUrl = gift ? getMemoryVideoUrl(gift.id) : null;
    blobUrlRef.current = memUrl;
    setAttemptIndex(0);
    setBlobUrl(memUrl);
    setIsRecovering(false);
    setFailed(false);
    triedBlobFetchRef.current = false;
    playbackStartedRef.current = false;
  }, [gift?.id, candidatesKey]);

  // If this gift video is already saved in CacheStorage, serve it from cache if playback hasn't started yet
  useEffect(() => {
    if (!enabled || !gift || candidates.length === 0) return;
    if (getMemoryVideoUrl(gift.id)) return;
    let cancelled = false;

    void getCachedVideoBlob(candidates).then((cachedBlob) => {
      if (cancelled || !cachedBlob) return;
      const objectUrl = URL.createObjectURL(cachedBlob);
      rememberMemoryVideoUrl(gift.id, objectUrl);
      if (!playbackStartedRef.current) {
        blobUrlRef.current = objectUrl;
        setBlobUrl(objectUrl);
        setFailed(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, gift?.id, candidatesKey, candidates]);

  const markPlaybackStarted = useCallback(() => {
    playbackStartedRef.current = true;
  }, []);

  const tryFetchBlobFallback = useCallback(async () => {
    if (!gift || triedBlobFetchRef.current || candidates.length === 0) {
      setFailed(true);
      setIsRecovering(false);
      return;
    }
    triedBlobFetchRef.current = true;
    setIsRecovering(true);

    const cachedBlob = await getCachedVideoBlob(candidates);
    if (cachedBlob) {
      const objectUrl = URL.createObjectURL(cachedBlob);
      rememberMemoryVideoUrl(gift.id, objectUrl);
      blobUrlRef.current = objectUrl;
      setBlobUrl(objectUrl);
      setIsRecovering(false);
      setFailed(false);
      return;
    }

    for (const url of candidates) {
      try {
        const isSameOrigin = !/^https?:\/\//i.test(url) || url.startsWith(window.location.origin);
        const res = await fetch(url, {credentials: isSameOrigin ? 'same-origin' : 'omit'});
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) continue;
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength < 1024) continue;
        const mp4Blob = new Blob([buffer], {type: 'video/mp4'});
        const objectUrl = URL.createObjectURL(mp4Blob);
        rememberMemoryVideoUrl(gift.id, objectUrl);
        blobUrlRef.current = objectUrl;
        setBlobUrl(objectUrl);
        setIsRecovering(false);
        setFailed(false);
        return;
      } catch {
        // Try next candidate URL
      }
    }

    setIsRecovering(false);
    setFailed(true);
  }, [gift, candidates]);

  const handleVideoError = useCallback(() => {
    if (!enabled || !gift) return;
    if (blobUrlRef.current) {
      // Cached in-memory Blob failed; fall back to live network candidate
      blobUrlRef.current = null;
      setBlobUrl(null);
      playbackStartedRef.current = false;
      if (candidates.length > 0) {
        setAttemptIndex(0);
        return;
      }
      setFailed(true);
      setIsRecovering(false);
      return;
    }
    if (attemptIndex + 1 < candidates.length) {
      playbackStartedRef.current = false;
      setAttemptIndex((idx) => idx + 1);
      return;
    }
    void tryFetchBlobFallback();
  }, [enabled, gift, attemptIndex, candidates.length, tryFetchBlobFallback]);

  const activeSrc =
    blobUrl || (attemptIndex < candidates.length ? candidates[attemptIndex] : undefined);

  return {
    activeSrc,
    isRecovering,
    failed: Boolean(gift && gift.videoAvailable === false && candidates.length === 0) || failed,
    handleVideoError,
    markPlaybackStarted,
  };
}

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {Gift} from '../types/gift';
import {RESOLVED_EMBEDDED_GIFTS} from '../utils/api';
import {
  getCachedVideoBlob,
  getSameOriginStreamUrl,
  isStreamProxyLikelyAvailable,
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
    const preferStreamProxy =
      isStreamProxyLikelyAvailable() &&
      Boolean(primaryUrl && /^https?:\/\//i.test(primaryUrl));

    const list = [
      preferStreamProxy ? getSameOriginStreamUrl(gift.id) : undefined,
      primaryUrl,
      gift.fallbackVideoUrl,
      !primaryUrl ? embeddedUrl : undefined,
    ].filter((u): u is string => Boolean(u && u.trim()));

    return Array.from(new Set(list));
  }, [gift?.id, gift?.videoUrl, gift?.fallbackVideoUrl]);

  const candidatesKey = candidates.join('|');
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isRecovering, setIsRecovering] = useState(false);
  const [failed, setFailed] = useState(false);
  const blobUrlRef = useRef<string | null>(null);
  const triedBlobFetchRef = useRef(false);

  const revokeCurrentBlob = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    revokeCurrentBlob();
    setAttemptIndex(0);
    setBlobUrl(null);
    setIsRecovering(false);
    setFailed(false);
    triedBlobFetchRef.current = false;
  }, [gift?.id, candidatesKey, revokeCurrentBlob]);

  // If this gift video is already saved in the phone's CacheStorage, serve it immediately from cache
  useEffect(() => {
    if (!enabled || !gift || candidates.length === 0) return;
    let cancelled = false;

    void getCachedVideoBlob(candidates).then((cachedBlob) => {
      if (cancelled || !cachedBlob) return;
      const objectUrl = URL.createObjectURL(cachedBlob);
      revokeCurrentBlob();
      blobUrlRef.current = objectUrl;
      setBlobUrl(objectUrl);
      setFailed(false);
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, gift?.id, candidatesKey, candidates, revokeCurrentBlob]);

  useEffect(() => {
    return () => {
      revokeCurrentBlob();
    };
  }, [revokeCurrentBlob]);

  const tryFetchBlobFallback = useCallback(async () => {
    if (triedBlobFetchRef.current || candidates.length === 0) {
      setFailed(true);
      setIsRecovering(false);
      return;
    }
    triedBlobFetchRef.current = true;
    setIsRecovering(true);

    const cachedBlob = await getCachedVideoBlob(candidates);
    if (cachedBlob) {
      const objectUrl = URL.createObjectURL(cachedBlob);
      revokeCurrentBlob();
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
        revokeCurrentBlob();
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
  }, [candidates, revokeCurrentBlob]);

  const handleVideoError = useCallback(() => {
    if (!enabled || !gift) return;
    if (blobUrlRef.current) {
      // Even the in-memory Blob failed to decode
      setFailed(true);
      setIsRecovering(false);
      return;
    }
    if (attemptIndex + 1 < candidates.length) {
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
  };
}

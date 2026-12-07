import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {EMBEDDED_GIFTS} from '../data/embeddedGifts';
import type {Gift} from '../types/gift';

const embeddedVideoById = new Map(EMBEDDED_GIFTS.map((item) => [item.id, item.embeddedVideoUrl]));

interface UseResilientVideoOptions {
  gift: Gift | null;
  enabled?: boolean;
}

export function useResilientVideo({gift, enabled = true}: UseResilientVideoOptions) {
  const candidates = useMemo(() => {
    if (!gift) return [];
    const embeddedUrl = embeddedVideoById.get(gift.id);
    const list = [
      gift.videoUrl,
      gift.externalVideoUrl,
      gift.fallbackVideoUrl,
      embeddedUrl,
      gift.merged && gift.sourceType !== 'external' ? `/gifts/${gift.id}.mp4` : undefined,
      gift.sourceType !== 'external' && gift.videoFileName
        ? `/api/media/videos/${gift.videoFileName}`
        : undefined,
    ].filter((u): u is string => Boolean(u && u.trim()));

    return Array.from(new Set(list));
  }, [
    gift?.id,
    gift?.videoUrl,
    gift?.externalVideoUrl,
    gift?.fallbackVideoUrl,
    gift?.merged,
    gift?.sourceType,
    gift?.videoFileName,
  ]);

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
    failed: Boolean(gift && (gift.videoAvailable === false && candidates.length === 0)) || failed,
    handleVideoError,
  };
}

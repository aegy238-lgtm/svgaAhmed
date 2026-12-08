import {useCallback, useEffect, useRef, useState} from 'react';
import type {Gift} from '../types/gift';
import {getGiftThumbnailSrc, resolvePackedThumbDataUrl} from '../utils/media';

type ThumbGiftRef = Pick<Gift, 'id' | 'thumbnailUrl' | 'updatedAt' | 'mergedAt'> | null | undefined;

export function useGiftThumbnail(gift: ThumbGiftRef) {
  const primarySrc = getGiftThumbnailSrc(gift);
  const [packedSrc, setPackedSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const currentIdRef = useRef<string | undefined>(gift?.id);
  currentIdRef.current = gift?.id;

  useEffect(() => {
    setPackedSrc(null);
    setFailed(false);
  }, [gift?.id, primarySrc]);

  const handleError = useCallback(() => {
    const giftId = gift?.id;
    if (!giftId || packedSrc) {
      setFailed(true);
      return;
    }
    void resolvePackedThumbDataUrl(giftId).then((dataUrl) => {
      if (currentIdRef.current !== giftId) return;
      if (dataUrl) {
        setPackedSrc(dataUrl);
      } else {
        setFailed(true);
      }
    });
  }, [gift?.id, packedSrc]);

  return {
    src: packedSrc || primarySrc,
    failed,
    handleError,
  };
}

import {useCallback, useEffect, useState} from 'react';
import type {Gift} from '../types/gift';
import {getGiftPreviewFrameSrc} from '../utils/media';

type ThumbGiftRef = Pick<Gift, 'id' | 'videoUrl' | 'duration'> | null | undefined;

/**
 * Provides a "thumbnail" that is actually the gift's own MP4 video seeked to a frame.
 * No separate image files are generated or stored.
 */
export function useGiftThumbnail(gift: ThumbGiftRef) {
  const primarySrc = getGiftPreviewFrameSrc(gift);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [gift?.id, primarySrc]);

  const handleError = useCallback(() => {
    setFailed(true);
  }, []);

  return {
    src: primarySrc,
    failed,
    handleError,
  };
}

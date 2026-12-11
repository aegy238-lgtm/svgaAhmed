import {useCallback, useState} from 'react';
import type {Gift} from '../types/gift';
import {getEmbeddedCoverSync} from '../data/embeddedCovers';
import {getStaticCoverUrl} from '../utils/phoneCache';

type ThumbGiftRef = Pick<Gift, 'id' | 'thumbnailUrl' | 'updatedAt' | 'mergedAt'> | null | undefined;

export function useGiftThumbnail(gift: ThumbGiftRef) {
  const primarySrc = gift ? (getEmbeddedCoverSync(gift.id) || getStaticCoverUrl(gift as Gift)) : null;
  const [failed, setFailed] = useState(false);

  const handleError = useCallback(() => {
    setFailed(true);
  }, []);

  return {
    src: primarySrc,
    failed,
    handleError,
  };
}

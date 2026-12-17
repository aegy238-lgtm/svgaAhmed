import type {User} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckSquare,
  Download,
  FileAudio,
  FileUp,
  Film,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Link2,
  Lock,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  Moon,
  Music,
  Pause,
  Play,
  Puzzle,
  Repeat,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Unlock,
  Upload,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {auth, onFirebaseAuthStateChanged, signOutFirebase} from '../firebase';
import type {AppLanguage, Gift, ToastMessage} from '../types/gift';
import {
  createBuiltInDemoEffect,
  type DualChannelLayout,
  EFFECT_FORMATS,
  type EffectFormatId,
  FORMAT_META_MAP,
  formatBytesCompact,
  inspectAndBuildEffectItem,
  resolveRemoteEffectProxyUrl,
  type StudioEffectItem,
} from '../utils/effectFormats';
import {
  authorizeStudioClientExport,
  fetchStudioActivationStatus,
  resetLocalStudioActivation,
  restoreUserSubscriptionFromFirestore,
  type StudioLicenseState,
} from '../utils/studioActivationClient';
import {
  ActivationRequiredError,
  convertEffectFile,
  probeStudioEffectMedia,
  type StudioAudioProbeInfo,
  type StudioCompressionLevel,
  type StudioConvertResult,
  type StudioFpsMode,
} from '../utils/studioConverterClient';
import {AuthFormView} from './auth/AuthFormView';
import {ActivationGateModal, AdminCodesModal} from './studio/ActivationModals';
import {
  DualChannelVideoPlayer,
  type DualChannelInspectMode,
} from './studio/DualChannelVideoPlayer';
import {LottiePlayer} from './studio/LottiePlayer';
import {PagPlayer} from './studio/PagPlayer';
import {SvgaPartsPanel} from './studio/SvgaPartsPanel';
import {SvgaStudioPlayer} from './studio/SvgaStudioPlayer';

interface EffectsStudioPageProps {
  lang: AppLanguage;
  libraryGifts: Gift[];
  isDevMode?: boolean;
  licenseVersion?: number;
  onBackToShowcase: () => void;
  onNotify: (type: ToastMessage['type'], title: string, description?: string) => void;
}

type StageBackdrop = 'dark' | 'checker' | 'room' | 'light' | 'custom';
type StageFrame = 'fit' | 'phone' | 'square';
type StudioSideTab = 'convert' | 'svga-parts' | 'audio-bg' | 'files';
type ConvertTargetId = Exclude<EffectFormatId, 'pag' | 'lottie'>;

const ALL_ACCEPT_ATTR =
  '.pag,.svga,.json,.lottie,.mp4,.m4v,.mov,.webm,.gif,.webp,.apng,.png';

const CONVERT_TARGET_OPTIONS: Array<{
  id: ConvertTargetId;
  label: string;
  ext: string;
  descAr: string;
  descEn: string;
  supportsAudio: boolean;
}> = [
  {
    id: 'mp4',
    label: 'MP4',
    ext: '.mp4',
    descAr: 'فيديو H.264 قياسي متوافق مع كل الأجهزة',
    descEn: 'Standard H.264 video for universal playback',
    supportsAudio: true,
  },
  {
    id: 'dual-channel',
    label: 'Dual Channel',
    ext: '.mp4',
    descAr: 'فيديو شفاف بقناتي RGB + Alpha جنباً إلى جنب',
    descEn: 'Transparent split RGB + Alpha matte MP4',
    supportsAudio: true,
  },
  {
    id: 'vap',
    label: 'VAP',
    ext: '.mp4',
    descAr: 'ملف VAP مع صندوق vapc وشفافية كاملة',
    descEn: 'Tencent VAP MP4 with vapc alpha box',
    supportsAudio: true,
  },
  {
    id: 'yyeva',
    label: 'YYEVA',
    ext: '.mp4',
    descAr: 'ملف YYEVA مع صندوق yyeva وشفافية كاملة',
    descEn: 'YYEVA MP4 with yyeva metadata atom',
    supportsAudio: true,
  },
  {
    id: 'svga',
    label: 'SVGA',
    ext: '.svga',
    descAr: 'ملف SVGA 2.0 شفاف خفيف لهدايا الغرف',
    descEn: 'Lightweight transparent SVGA 2.0 archive',
    supportsAudio: false,
  },
  {
    id: 'webp',
    label: 'WebP',
    ext: '.webp',
    descAr: 'صورة WebP متحركة بشفافية 8-Bit وحجم صغير',
    descEn: 'Animated WebP with 8-bit alpha',
    supportsAudio: false,
  },
  {
    id: 'apng',
    label: 'APNG',
    ext: '.apng',
    descAr: 'صورة PNG متحركة بشفافية 32-Bit نقية',
    descEn: 'Lossless 32-bit RGBA animated PNG',
    supportsAudio: false,
  },
  {
    id: 'gif',
    label: 'GIF',
    ext: '.gif',
    descAr: 'صورة GIF متحركة شفافة متوافقة مع الكل',
    descEn: 'Universal transparent animated GIF',
    supportsAudio: false,
  },
  {
    id: 'mov',
    label: 'MOV',
    ext: '.mov',
    descAr: 'ملف QuickTime للمونتاج (H.264 أو ProRes شفاف)',
    descEn: 'Apple QuickTime MOV (H.264 / ProRes Alpha)',
    supportsAudio: true,
  },
];

export function EffectsStudioPage({
  lang,
  libraryGifts,
  isDevMode = false,
  licenseVersion = 0,
  onBackToShowcase,
  onNotify,
}: EffectsStudioPageProps) {
  const isAr = lang === 'ar';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const syncedAudioRef = useRef<HTMLAudioElement | null>(null);

  const [activeFormat, setActiveFormat] = useState<EffectFormatId>('pag');
  const [sideTab, setSideTab] = useState<StudioSideTab>('convert');
  const [mobileStageExpanded, setMobileStageExpanded] = useState(false);
  const [svgaPartCountById, setSvgaPartCountById] = useState<Record<string, number>>({});

  // Activation & Admin Code Gate State
  const [license, setLicense] = useState<StudioLicenseState>({
    checked: false,
    activated: false,
    permanent: false,
    expiresAt: null,
    licenseToken: null,
  });
  const [activationModalOpen, setActivationModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const pendingLicenseActionRef = useRef<
    | {type: 'convert'; overrideTarget?: ConvertTargetId}
    | {type: 'export-svga'; bytes: Uint8Array; suggestedName: string}
    | null
  >(null);

  const [itemsByFormat, setItemsByFormat] = useState<
    Partial<Record<EffectFormatId, StudioEffectItem[]>>
  >({});
  const [selectedIdByFormat, setSelectedIdByFormat] = useState<
    Partial<Record<EffectFormatId, string>>
  >({});
  const [liveMetaById, setLiveMetaById] = useState<
    Record<
      string,
      {
        width?: number;
        height?: number;
        durationSec?: number;
        fps?: number;
        framesCount?: number;
        extra?: string;
        hasAudio?: boolean;
        audioBlobUrl?: string;
      }
    >
  >({});
  const [probeById, setProbeById] = useState<Record<string, StudioAudioProbeInfo>>({});
  const [probingId, setProbingId] = useState<string | null>(null);

  // Stage & Playback Controls
  const [backdrop, setBackdrop] = useState<StageBackdrop>('checker');
  const [customBg, setCustomBg] = useState<{
    url: string;
    kind: 'image' | 'video';
    name: string;
  } | null>(null);
  const [customBgFit, setCustomBgFit] = useState<'cover' | 'contain'>('cover');
  const [customBgDim, setCustomBgDim] = useState(20);

  const [frameMode, setFrameMode] = useState<StageFrame>('fit');
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [speed, setSpeed] = useState(1);
  const [progress, setProgress] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{progress: number; token: number} | null>(null);
  const [restartToken, setRestartToken] = useState(0);

  // Audio Replacement State
  const [replacedAudio, setReplacedAudio] = useState<{
    file: File;
    url: string;
    name: string;
  } | null>(null);

  // Dual-Channel / VAP / YYEVA Inspector Controls
  const [dualInspectMode, setDualInspectMode] =
    useState<DualChannelInspectMode>('composite');
  const [dualLayout, setDualLayout] = useState<DualChannelLayout>('auto');

  // Conversion State
  const [targetFormat, setTargetFormat] = useState<ConvertTargetId>('dual-channel');
  const [convertFpsMode, setConvertFpsMode] = useState<StudioFpsMode>('original');
  const [convertFps, setConvertFps] = useState<number>(24);
  const [convertCompression, setConvertCompression] =
    useState<StudioCompressionLevel>('balanced');
  const [convertScale, setConvertScale] = useState<100 | 75 | 50>(100);
  const [convertAudioMode, setConvertAudioMode] = useState<'keep' | 'replace' | 'mute'>('keep');
  const [movAlpha, setMovAlpha] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [convertProgress, setConvertProgress] = useState<{
    message: string;
    percent: number;
  } | null>(null);
  const [lastConverted, setLastConverted] = useState<
    (StudioConvertResult & {url: string}) | null
  >(null);

  // Remote URL loader & Drag-Drop state
  const [urlDrawerOpen, setUrlDrawerOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlLoading, setUrlLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);

  const createdBlobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((user) => {
      setFirebaseUser(user);
      if (user) {
        void restoreUserSubscriptionFromFirestore(user).then((restored) => {
          if (restored?.activated) {
            setLicense(restored);
          }
        });
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    void fetchStudioActivationStatus().then((st) => {
      if (active) {
        setLicense((prev) => (!st.activated && prev.activated ? prev : st));
      }
    });
    return () => {
      active = false;
    };
  }, [licenseVersion]);

  useEffect(() => {
    return () => {
      for (const u of createdBlobUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // Ignore cleanup errors
        }
      }
      createdBlobUrlsRef.current = [];
    };
  }, []);

  // Ensure every visited format has a real runnable demo or library samples ready
  useEffect(() => {
    let cancelled = false;
    const existing = itemsByFormat[activeFormat];
    if (existing && existing.length > 0) return;

    const hydrateFormat = async () => {
      if (activeFormat === 'mp4' && libraryGifts.length > 0) {
        const pool = [
          ...libraryGifts.filter((g) => g.featured),
          ...libraryGifts.filter((g) => !g.featured),
        ].slice(0, 8);
        const mapped: StudioEffectItem[] = pool.map((g) => ({
          id: `lib-${g.id}`,
          name: `${g.id} · ${g.name}`,
          format: 'mp4',
          sourceKind: 'library',
          url: g.videoUrl,
          sizeBytes: g.size,
          width: g.width,
          height: g.height,
          durationSec: g.duration,
          hasAlpha: false,
          extraNotes: ['H.264 / Library'],
        }));
        if (!cancelled && mapped.length > 0) {
          setItemsByFormat((prev) => ({...prev, mp4: mapped}));
          setSelectedIdByFormat((prev) => ({...prev, mp4: mapped[0].id}));
        }
        return;
      }

      const demo = await createBuiltInDemoEffect(activeFormat, libraryGifts);
      if (cancelled || !demo) return;
      if (demo.url?.startsWith('blob:')) {
        createdBlobUrlsRef.current.push(demo.url);
      }
      setItemsByFormat((prev) => {
        if (prev[activeFormat]?.length) return prev;
        return {...prev, [activeFormat]: [demo]};
      });
      setSelectedIdByFormat((prev) => {
        if (prev[activeFormat]) return prev;
        return {...prev, [activeFormat]: demo.id};
      });
    };

    void hydrateFormat();
    return () => {
      cancelled = true;
    };
  }, [activeFormat, itemsByFormat, libraryGifts]);

  const activeItems = useMemo(
    () => itemsByFormat[activeFormat] ?? [],
    [itemsByFormat, activeFormat],
  );

  const selectedItem = useMemo(() => {
    const targetId = selectedIdByFormat[activeFormat];
    return activeItems.find((i) => i.id === targetId) ?? activeItems[0] ?? null;
  }, [activeItems, selectedIdByFormat, activeFormat]);

  const activeFormatMeta = FORMAT_META_MAP.get(activeFormat) ?? EFFECT_FORMATS[0];

  // Auto-suggest smart default target format when switching source format
  useEffect(() => {
    if (activeFormat === 'mp4') setTargetFormat('vap');
    else if (activeFormat === 'mov') setTargetFormat('mp4');
    else if (activeFormat === 'vap') setTargetFormat('yyeva');
    else if (activeFormat === 'yyeva') setTargetFormat('vap');
    else if (activeFormat === 'dual-channel') setTargetFormat('apng');
    else if (activeFormat === 'gif') setTargetFormat('webp');
    else if (activeFormat === 'webp') setTargetFormat('gif');
    else if (activeFormat === 'apng') setTargetFormat('webp');
    else setTargetFormat('dual-channel');
  }, [activeFormat]);

  useEffect(() => {
    setConvertError(null);
  }, [selectedItem?.id, targetFormat]);

  // Probe active item's audio & codec & VAP/YYEVA atom details via server ffprobe / client inspect
  useEffect(() => {
    if (!selectedItem || probeById[selectedItem.id]) return;
    let cancelled = false;
    setProbingId(selectedItem.id);
    void probeStudioEffectMedia(selectedItem)
      .then((info) => {
        if (cancelled) return;
        setProbeById((prev) => ({...prev, [selectedItem.id]: info}));
        if (info.dualBoxMeta && !selectedItem.dualBoxMeta) {
          const detectedFmt =
            info.dualBoxMeta.kind === 'vapc'
              ? 'vap'
              : info.dualBoxMeta.kind === 'yyeva'
                ? 'yyeva'
                : selectedItem.format;
          setItemsByFormat((prev) => {
            const list = prev[selectedItem.format] ?? [];
            if (detectedFmt !== selectedItem.format && selectedItem.format === 'mp4') {
              const updated: StudioEffectItem = {
                ...selectedItem,
                format: detectedFmt,
                dualBoxMeta: info.dualBoxMeta,
                dualLayout: 'auto',
                width: info.dualBoxMeta?.renderWidth ?? selectedItem.width,
                height: info.dualBoxMeta?.renderHeight ?? selectedItem.height,
                fps: info.dualBoxMeta?.fps ?? info.fps,
                durationSec: info.durationSec ?? selectedItem.durationSec,
                hasAlpha: true,
              };
              const nextSrc = list.filter((x) => x.id !== selectedItem.id);
              const nextDst = [updated, ...(prev[detectedFmt] ?? [])];
              return {...prev, [selectedItem.format]: nextSrc, [detectedFmt]: nextDst};
            }
            return {
              ...prev,
              [selectedItem.format]: list.map((x) =>
                x.id === selectedItem.id
                  ? {
                      ...x,
                      dualBoxMeta: info.dualBoxMeta,
                      dualLayout: x.dualLayout || 'auto',
                      hasAlpha: true,
                    }
                  : x,
              ),
            };
          });
          if (detectedFmt !== selectedItem.format && selectedItem.format === 'mp4') {
            setActiveFormat(detectedFmt);
            setSelectedIdByFormat((prev) => ({...prev, [detectedFmt]: selectedItem.id}));
          }
        }
        if (info.pagAudioBlob) {
          const url = URL.createObjectURL(info.pagAudioBlob);
          createdBlobUrlsRef.current.push(url);
          setLiveMetaById((prev) => ({
            ...prev,
            [selectedItem.id]: {
              ...prev[selectedItem.id],
              hasAudio: true,
              audioBlobUrl: url,
            },
          }));
        }
      })
      .finally(() => {
        if (!cancelled) setProbingId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedItem?.id]);

  // Reset per-item playback & audio replacement alert when switching effect
  useEffect(() => {
    setProgress(0);
    setStageError(null);
    setSeekRequest(null);
    setLastConverted(null);
    if (selectedItem?.dualLayout) {
      setDualLayout(selectedItem.dualLayout);
    } else {
      setDualLayout('auto');
    }
  }, [selectedItem?.id]);

  const activeLiveMeta = selectedItem ? liveMetaById[selectedItem.id] : undefined;
  const activeProbe = selectedItem ? probeById[selectedItem.id] : undefined;

  const detectedHasAudio = Boolean(
    activeProbe?.hasAudio || activeLiveMeta?.hasAudio,
  );
  const externalAudioUrl =
    replacedAudio?.url || activeLiveMeta?.audioBlobUrl || null;

  // Keep convertAudioMode synced when user uploads/clears replacement audio
  useEffect(() => {
    if (replacedAudio) {
      setConvertAudioMode('replace');
    } else if (convertAudioMode === 'replace') {
      setConvertAudioMode('keep');
    }
  }, [replacedAudio]);

  // Sync Native <video> audio/playback (MP4 / MOV)
  useEffect(() => {
    const v = videoRef.current;
    if (
      !v ||
      !selectedItem ||
      (selectedItem.format !== 'mp4' && selectedItem.format !== 'mov')
    ) {
      return;
    }
    v.muted = muted || Boolean(replacedAudio);
    v.volume = Math.max(0, Math.min(1, volume));
    v.loop = loop;
    v.playbackRate = speed;
    if (playing) {
      void v.play().catch(() => {
        // Fallback if browser autoplay requires muted start
        v.muted = true;
        void v.play().catch(() => {});
      });
    } else {
      v.pause();
    }
  }, [playing, loop, muted, volume, speed, replacedAudio, selectedItem?.id, selectedItem?.format]);

  // Sync External <audio> element (PAG embedded audio OR user replacement audio)
  useEffect(() => {
    const a = syncedAudioRef.current;
    if (!a || !externalAudioUrl) return;
    a.muted = muted;
    a.volume = Math.max(0, Math.min(1, volume));
    a.loop = loop;
    a.playbackRate = speed;
    if (playing) {
      void a.play().catch(() => {});
    } else {
      a.pause();
    }
  }, [playing, loop, muted, volume, speed, externalAudioUrl, restartToken]);

  const appendBuiltItems = useCallback(
    (builtList: StudioEffectItem[], focusFirst = true) => {
      if (builtList.length === 0) return;
      setItemsByFormat((prev) => {
        const next = {...prev};
        for (const item of builtList) {
          if (item.url?.startsWith('blob:')) {
            createdBlobUrlsRef.current.push(item.url);
          }
          const current = next[item.format] ?? [];
          next[item.format] = [item, ...current];
        }
        return next;
      });
      if (focusFirst) {
        const first = builtList[0];
        setActiveFormat(first.format);
        setSelectedIdByFormat((prev) => ({...prev, [first.format]: first.id}));
        setPlaying(true);
      }
    },
    [],
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const built: StudioEffectItem[] = [];
      for (const file of files) {
        try {
          const item = await inspectAndBuildEffectItem({
            id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            preferredFormat: activeFormat,
            file,
          });
          built.push(item);
        } catch {
          onNotify(
            'error',
            isAr ? `تعذر قراءة الملف ${file.name}` : `Failed to read ${file.name}`,
          );
        }
      }

      if (built.length > 0) {
        appendBuiltItems(built, true);
        if (built[0].format === 'svga') {
          setSideTab('svga-parts');
        }
        onNotify(
          'success',
          isAr ? `تم تحميل ${built.length} ملف في العارض` : `Loaded ${built.length} effect(s)`,
          `${built[0].format.toUpperCase()} · ${built[0].name}`,
        );
      }
    },
    [activeFormat, appendBuiltItems, isAr, onNotify],
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFilesSelected(e.target.files);
    }
    e.target.value = '';
  };

  const handleCustomBgUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);
    const url = URL.createObjectURL(file);
    createdBlobUrlsRef.current.push(url);
    setCustomBg({
      url,
      kind: isVideo ? 'video' : 'image',
      name: file.name,
    });
    setBackdrop('custom');
    onNotify(
      'success',
      isAr ? 'تم تطبيق خلفية المعاينة المخصصة' : 'Custom preview backdrop applied',
      file.name,
    );
  };

  const handleAudioUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    createdBlobUrlsRef.current.push(url);
    setReplacedAudio({file, url, name: file.name});
    setMuted(false);
    setPlaying(true);
    setRestartToken((t) => t + 1);
    onNotify(
      'success',
      isAr ? 'تم استبدال صوت الهدية للمعاينة والتصدير' : 'Replacement audio loaded',
      file.name,
    );
  };

  const handleLoadRemoteUrl = async () => {
    const raw = urlInput.trim();
    if (!raw) return;
    if (!/^https?:\/\//i.test(raw)) {
      onNotify(
        'error',
        isAr ? 'أدخل رابط http أو https صحيح' : 'Enter a valid http/https URL',
      );
      return;
    }

    setUrlLoading(true);
    try {
      const proxied = resolveRemoteEffectProxyUrl(raw);
      const res = await fetch(proxied);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      const urlName = decodeURIComponent(
        raw.split(/[?#]/)[0].split('/').pop() || 'remote-effect',
      );
      const item = await inspectAndBuildEffectItem({
        id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: urlName,
        preferredFormat: activeFormat,
        url: raw,
        arrayBuffer: buffer,
      });

      appendBuiltItems([item], true);
      if (item.format === 'svga') {
        setSideTab('svga-parts');
      }
      setUrlInput('');
      setUrlDrawerOpen(false);
      onNotify(
        'success',
        isAr ? 'تم جلب الملف وتحليله بنجاح' : 'Remote effect loaded & analyzed',
        `${item.format.toUpperCase()} · ${formatBytesCompact(item.sizeBytes)}`,
      );
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر تحميل الرابط الخارجي' : 'Failed to fetch remote file',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setUrlLoading(false);
    }
  };

  const performSvgaDownload = useCallback(
    (bytes: Uint8Array, suggestedName: string) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const url = URL.createObjectURL(new Blob([copy], {type: 'application/octet-stream'}));
      createdBlobUrlsRef.current.push(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotify(
        'success',
        isAr ? 'تم تصدير ملف SVGA 2.0 بالقطع المرتبة بنجاح' : 'Ordered SVGA 2.0 exported',
        `${suggestedName} · ${formatBytesCompact(bytes.byteLength)}`,
      );
    },
    [isAr, onNotify],
  );

  const handleApplyModifiedSvga = useCallback(
    (bytes: Uint8Array, partCount: number) => {
      if (!selectedItem || selectedItem.format !== 'svga') return;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const nextUrl = URL.createObjectURL(new Blob([copy], {type: 'application/octet-stream'}));
      createdBlobUrlsRef.current.push(nextUrl);

      setSvgaPartCountById((prev) => ({...prev, [selectedItem.id]: partCount}));
      setItemsByFormat((prev) => {
        const list = prev.svga ?? [];
        return {
          ...prev,
          svga: list.map((it) =>
            it.id === selectedItem.id
              ? {
                  ...it,
                  url: nextUrl,
                  arrayBuffer: copy.buffer,
                  sizeBytes: bytes.byteLength,
                }
              : it,
          ),
        };
      });
      setRestartToken((t) => t + 1);
    },
    [selectedItem],
  );

  const handleExportModifiedSvga = useCallback(
    async (bytes: Uint8Array, suggestedName: string) => {
      if (!license.activated) {
        pendingLicenseActionRef.current = {type: 'export-svga', bytes, suggestedName};
        setActivationModalOpen(true);
        return;
      }
      try {
        await authorizeStudioClientExport();
        performSvgaDownload(bytes, suggestedName);
      } catch {
        setLicense((prev) => ({...prev, activated: false, licenseToken: null}));
        pendingLicenseActionRef.current = {type: 'export-svga', bytes, suggestedName};
        setActivationModalOpen(true);
      }
    },
    [license.activated, performSvgaDownload],
  );

  const handleConvert = async (overrideTarget?: ConvertTargetId, bypassLocalGate = false) => {
    if (!selectedItem || isConverting) return;
    if (!bypassLocalGate && !license.activated) {
      pendingLicenseActionRef.current = {type: 'convert', overrideTarget};
      setActivationModalOpen(true);
      return;
    }

    const chosenTarget = overrideTarget ?? targetFormat;
    setIsConverting(true);
    setConvertError(null);
    setConvertProgress({
      message: isAr ? 'جاري التحضير...' : 'Preparing...',
      percent: 5,
    });

    try {
      const itemWithLayout: StudioEffectItem = isDualType
        ? {...selectedItem, dualLayout}
        : selectedItem;
      const result = await convertEffectFile({
        item: itemWithLayout,
        targetFormat: chosenTarget,
        audioFile: replacedAudio?.file ?? null,
        audioMode: convertAudioMode,
        fps: convertFps,
        fpsMode: convertFpsMode,
        compressionLevel: convertCompression,
        scalePercent: convertScale,
        movAlpha: chosenTarget === 'mov' ? movAlpha : false,
        onStatus: (message, percent) => {
          setConvertProgress({message, percent: percent ?? 50});
        },
      });
      const url = URL.createObjectURL(result.blob);
      createdBlobUrlsRef.current.push(url);
      setLastConverted({...result, url});
      onNotify(
        'success',
        isAr ? `تم التحويل إلى ${chosenTarget.toUpperCase()} بنجاح` : `Converted to ${chosenTarget.toUpperCase()}`,
        `${result.fileName} · ${formatBytesCompact(result.blob.size)}`,
      );
    } catch (err) {
      if (err instanceof ActivationRequiredError) {
        setLicense((prev) => ({...prev, activated: false, licenseToken: null}));
        pendingLicenseActionRef.current = {type: 'convert', overrideTarget: chosenTarget};
        setActivationModalOpen(true);
        return;
      }
      const errMsg =
        err instanceof Error && err.message
          ? err.message
          : isAr
            ? 'تعذر إتمام التحويل — تحقق من صيغة الملف أو جرّب تقليل المقياس'
            : 'Conversion failed — check the source file or lower the scale';
      setConvertError(errMsg);
      onNotify(
        'error',
        isAr ? 'تعذر إتمام التحويل' : 'Conversion failed',
        errMsg,
      );
    } finally {
      setIsConverting(false);
    }
  };

  const handleOpenConvertedInStudio = async () => {
    if (!lastConverted) return;
    try {
      const file = new File([lastConverted.blob], lastConverted.fileName, {
        type: lastConverted.mimeType,
      });
      const built = await inspectAndBuildEffectItem({
        id: `conv-${Date.now()}`,
        name: lastConverted.fileName,
        preferredFormat: lastConverted.targetFormat,
        file,
      });
      appendBuiltItems([built], true);
      onNotify(
        'info',
        isAr ? 'تم فتح الملف المحوّل داخل العارض' : 'Opened converted file in Studio',
      );
    } catch {
      onNotify('error', isAr ? 'تعذر فتح الملف المحوّل' : 'Could not open converted file');
    }
  };

  const handleRemoveItem = (format: EffectFormatId, id: string) => {
    setItemsByFormat((prev) => {
      const current = prev[format] ?? [];
      return {...prev, [format]: current.filter((i) => i.id !== id)};
    });
    if (selectedIdByFormat[format] === id) {
      setSelectedIdByFormat((prev) => {
        const next = {...prev};
        delete next[format];
        return next;
      });
    }
  };

  const handleRestoreDemo = async () => {
    const demo = await createBuiltInDemoEffect(activeFormat, libraryGifts);
    if (!demo) return;
    if (demo.url?.startsWith('blob:')) createdBlobUrlsRef.current.push(demo.url);
    setItemsByFormat((prev) => {
      const current = prev[activeFormat] ?? [];
      const filtered = current.filter((i) => i.id !== demo.id);
      return {...prev, [activeFormat]: [...filtered, demo]};
    });
    setSelectedIdByFormat((prev) => ({...prev, [activeFormat]: demo.id}));
    setPlaying(true);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  };

  const handleScrub = (pct: number) => {
    const clamped = Math.max(0, Math.min(1, pct));
    setProgress(clamped);
    setSeekRequest({progress: clamped, token: Date.now()});
    const v = videoRef.current;
    if (
      v &&
      selectedItem &&
      (selectedItem.format === 'mp4' || selectedItem.format === 'mov') &&
      v.duration
    ) {
      v.currentTime = clamped * v.duration;
    }
    const a = syncedAudioRef.current;
    if (a && a.duration && Number.isFinite(a.duration)) {
      a.currentTime = clamped * a.duration;
    }
  };

  const handleRestart = () => {
    setProgress(0);
    setRestartToken((t) => t + 1);
    setPlaying(true);
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      void v.play().catch(() => {});
    }
    const a = syncedAudioRef.current;
    if (a) {
      a.currentTime = 0;
      void a.play().catch(() => {});
    }
  };

  const updateLiveMeta = useCallback(
    (
      id: string,
      patch: {
        width?: number;
        height?: number;
        durationSec?: number;
        fps?: number;
        framesCount?: number;
        extra?: string;
        hasAudio?: boolean;
        audioBlobUrl?: string;
      },
    ) => {
      setLiveMetaById((prev) => ({
        ...prev,
        [id]: {...prev[id], ...patch},
      }));
    },
    [],
  );

  const resolvedWidth = activeLiveMeta?.width ?? selectedItem?.width;
  const resolvedHeight = activeLiveMeta?.height ?? selectedItem?.height;
  const resolvedDuration = activeLiveMeta?.durationSec ?? selectedItem?.durationSec;
  const resolvedFps = activeLiveMeta?.fps ?? selectedItem?.fps;
  const resolvedFrames = activeLiveMeta?.framesCount ?? selectedItem?.framesCount;

  const isDualType =
    activeFormat === 'vap' || activeFormat === 'yyeva' || activeFormat === 'dual-channel';
  const isImageAnim =
    activeFormat === 'gif' || activeFormat === 'webp' || activeFormat === 'apng';
  const isSpeedCapable =
    activeFormat === 'lottie' || isDualType || activeFormat === 'mp4' || activeFormat === 'mov';

  const stageSurfaceStyle = useMemo(() => {
    if (backdrop === 'light') return {backgroundColor: '#E2E8F0'};
    if (backdrop === 'checker') {
      return {
        backgroundColor: '#0A101B',
        backgroundImage:
          'linear-gradient(45deg, #131D2E 25%, transparent 25%), linear-gradient(-45deg, #131D2E 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #131D2E 75%), linear-gradient(-45deg, transparent 75%, #131D2E 75%)',
        backgroundSize: '24px 24px',
        backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0',
      };
    }
    if (backdrop === 'room') {
      return {
        background:
          'radial-gradient(circle at 50% 25%, rgba(45, 212, 191, 0.16), transparent 55%), linear-gradient(180deg, #0D1628 0%, #05080F 100%)',
      };
    }
    return {backgroundColor: '#060A13'};
  }, [backdrop]);

  const frameBoxClass =
    frameMode === 'phone'
      ? 'h-full max-h-[310px] sm:max-h-[460px] lg:max-h-[min(100%,620px)] w-auto max-w-full aspect-[9/16] rounded-[24px] sm:rounded-[34px] border-[4px] sm:border-[5px] border-[#1E293B] ring-1 ring-white/[0.14] shadow-[0_24px_72px_rgba(0,0,0,0.85)] overflow-hidden'
      : frameMode === 'square'
        ? 'h-full max-h-[290px] sm:max-h-[440px] lg:max-h-[min(100%,540px)] w-auto max-w-full aspect-square rounded-2xl border border-white/[0.14] shadow-2xl overflow-hidden'
        : 'w-full h-full rounded-xl lg:rounded-2xl border border-white/[0.07] overflow-hidden';

  const selectedTargetOption =
    CONVERT_TARGET_OPTIONS.find((o) => o.id === targetFormat) ?? CONVERT_TARGET_OPTIONS[0];
  const canSameFormatAudioExport =
    activeFormat === 'mp4' ||
    activeFormat === 'mov' ||
    activeFormat === 'vap' ||
    activeFormat === 'yyeva' ||
    activeFormat === 'dual-channel';
  const activeSvgaPartCount =
    selectedItem?.format === 'svga' ? svgaPartCountById[selectedItem.id] : undefined;

  return (
    <div
      className="min-h-dvh lg:h-dvh lg:overflow-hidden flex flex-col bg-[#05080F] text-[#F1F5F9]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ALL_ACCEPT_ATTR}
        onChange={handleFileInputChange}
        className="hidden"
      />
      <input
        ref={bgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"
        onChange={handleCustomBgUpload}
        className="hidden"
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.aac,.m4a,.ogg,.flac"
        onChange={handleAudioUpload}
        className="hidden"
      />

      {/* Synced External Audio Element (PAG embedded audio or user-replaced audio) */}
      {externalAudioUrl && (
        <audio
          ref={syncedAudioRef}
          src={externalAudioUrl}
          preload="auto"
          className="hidden"
        />
      )}

      {/* Compact Sticky Studio Header (<= 10% mobile viewport height) */}
      <header className="sticky top-0 z-30 shrink-0 bg-[#070B14]/95 backdrop-blur-md border-b border-white/[0.07]">
        <div className="px-2.5 sm:px-5 h-12 sm:h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBackToShowcase}
              className="min-h-[40px] sm:h-9 px-2.5 sm:px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              aria-label={isAr ? 'العودة للمعرض' : 'Back to Gallery'}
            >
              {isAr ? (
                <ArrowRight className="w-4 h-4 text-[#2DD4BF]" />
              ) : (
                <ArrowLeft className="w-4 h-4 text-[#2DD4BF]" />
              )}
              <span className="hidden sm:inline">{isAr ? 'العودة للمعرض' : 'Back to Gallery'}</span>
            </button>

            <div className="min-w-0">
              <h1 className="font-brand text-xs sm:text-base font-bold text-white truncate">
                {isAr ? 'ستوديو الصيغ والتحويل' : 'Effects & Converter Studio'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Activation Status / Unlock Trigger */}
            <button
              type="button"
              onClick={() => setActivationModalOpen(true)}
              className={`min-h-[40px] sm:h-9 px-2.5 sm:px-3 rounded-lg border text-[11px] sm:text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                license.activated
                  ? 'bg-emerald-500/14 border-emerald-500/35 text-emerald-300'
                  : 'bg-amber-500/14 hover:bg-amber-500/24 border-amber-400/40 text-amber-200'
              }`}
              title={
                license.activated
                  ? isAr
                    ? 'الحساب مفعّل للتحويل والتصدير'
                    : 'Conversion & export unlocked'
                  : isAr
                    ? 'إدخال كود تفعيل التحويل'
                    : 'Enter activation code'
              }
            >
              {license.activated ? (
                <Unlock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              )}
              <span>
                {license.activated
                  ? license.permanent
                    ? isAr
                      ? 'مفعّل'
                      : 'Active'
                    : isAr
                      ? 'اشتراك نشط'
                      : 'Active'
                  : isAr
                    ? 'تفعيل'
                    : 'Activate'}
              </span>
            </button>

            {isDevMode && license.activated && (
              <button
                type="button"
                onClick={async () => {
                  await resetLocalStudioActivation();
                  setLicense({
                    checked: true,
                    activated: false,
                    permanent: false,
                    expiresAt: null,
                    licenseToken: null,
                  });
                  onNotify('info', isAr ? 'تمت إعادة ضبط حالة التفعيل للاختبار' : 'Activation reset');
                }}
                className="min-h-[40px] sm:h-9 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] text-[10px] text-slate-400 hover:text-white cursor-pointer hidden md:inline-flex items-center gap-1"
                title={isAr ? 'اختبار حالة القفل' : 'Reset test activation'}
              >
                <Lock className="w-3 h-3" />
              </button>
            )}

            {/* Optional Account Login / Profile Trigger */}
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={`min-h-[40px] min-w-[40px] sm:h-9 sm:px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                firebaseUser
                  ? 'bg-[#2DD4BF]/12 border-[#2DD4BF]/35 text-[#5EEAD4]'
                  : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.1] text-slate-200'
              }`}
              title={
                firebaseUser?.email ||
                (isAr ? 'تسجيل الدخول أو إنشاء حساب (اختياري)' : 'Sign in or create account (optional)')
              }
              aria-label={isAr ? 'الحساب' : 'Account'}
            >
              {firebaseUser ? (
                <UserIcon className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
              ) : (
                <LogIn className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
              )}
              <span className="hidden md:inline max-w-[110px] truncate">
                {firebaseUser
                  ? firebaseUser.displayName || firebaseUser.email?.split('@')[0] || (isAr ? 'حسابي' : 'Account')
                  : isAr
                    ? 'دخول'
                    : 'Sign In'}
              </span>
            </button>

            {/* Admin Codes Generator Modal Trigger */}
            <button
              type="button"
              onClick={() => setAdminModalOpen(true)}
              className="min-h-[40px] min-w-[40px] sm:h-9 sm:px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title={isAr ? 'إدارة وإصدار أكواد التفعيل' : 'Manage Activation Codes'}
              aria-label={isAr ? 'أكواد التفعيل' : 'Admin Codes'}
            >
              <ShieldCheck className="w-4 h-4 text-[#2DD4BF]" />
              <span className="hidden lg:inline">{isAr ? 'أكواد الإدارة' : 'Codes'}</span>
            </button>

            {/* Load URL Drawer Trigger */}
            <button
              type="button"
              onClick={() => setUrlDrawerOpen((v) => !v)}
              className={`min-h-[40px] min-w-[40px] sm:h-9 sm:px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                urlDrawerOpen
                  ? 'bg-[#2DD4BF]/15 border-[#2DD4BF]/45 text-[#5EEAD4]'
                  : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.1] text-slate-200'
              }`}
              title={isAr ? 'تحميل من رابط' : 'Load URL'}
              aria-label={isAr ? 'تحميل من رابط' : 'Load URL'}
            >
              <Link2 className="w-4 h-4 text-[#2DD4BF]" />
              <span className="hidden lg:inline">{isAr ? 'رابط' : 'URL'}</span>
            </button>

            {/* Primary Upload Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] sm:h-9 px-3 sm:px-4 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-[0_6px_20px_rgba(45,212,191,0.28)]"
            >
              <FileUp className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{isAr ? 'رفع' : 'Upload'}</span>
            </button>
          </div>
        </div>

        {/* Remote URL Input Strip */}
        {urlDrawerOpen && (
          <div className="px-3 sm:px-5 py-2.5 border-t border-white/[0.06] bg-[#0A101B]">
            <div className="max-w-4xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleLoadRemoteUrl();
                }}
                placeholder={
                  isAr
                    ? 'الصق رابط ملف مباشر (.pag, .svga, .json, .mp4, .mov, .gif, .webp, .apng)'
                    : 'Paste direct URL (.pag, .svga, .json, .mp4, .mov, .gif, .webp, .apng)'
                }
                dir="ltr"
                className="flex-1 h-10 px-3 rounded-lg bg-[#05080F] border border-white/[0.12] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/55"
              />
              <button
                type="button"
                disabled={urlLoading || !urlInput.trim()}
                onClick={() => void handleLoadRemoteUrl()}
                className="h-10 px-4 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
              >
                {urlLoading
                  ? isAr
                    ? 'جاري التحميل...'
                    : 'Loading...'
                  : isAr
                    ? 'جلب وتشغيل'
                    : 'Load & Play'}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Formats Switcher Strip (Non-sticky on mobile to preserve viewport space; docked cleanly on desktop) */}
      <div className="shrink-0 px-2.5 sm:px-5 py-2 border-b border-white/[0.06] bg-[#060912] flex items-center lg:justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {EFFECT_FORMATS.map((fmt) => {
            const active = fmt.id === activeFormat;
            const customCount = (itemsByFormat[fmt.id] ?? []).filter(
              (i) => !i.isBuiltInDemo,
            ).length;
            return (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setActiveFormat(fmt.id)}
                className={`min-h-[36px] sm:h-8 px-3 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2DD4BF]/16 border-[#2DD4BF]/55 text-[#5EEAD4]'
                    : 'bg-[#0A101B] border-white/[0.08] text-slate-300 hover:border-white/[0.2] hover:text-white'
                }`}
              >
                <span className="font-code">{fmt.label}</span>
                {customCount > 0 && (
                  <span className="font-code text-[10px] font-bold text-[#2DD4BF] tabular-nums">
                    {customCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Desktop Quick File Telemetry Summary */}
        {selectedItem && (
          <div
            className="hidden xl:flex items-center gap-2 text-[11px] text-slate-400 font-code tabular-nums shrink-0 max-w-[320px]"
            dir="ltr"
          >
            <span className="text-slate-200 truncate">{selectedItem.name}</span>
            {resolvedWidth && resolvedHeight && (
              <>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  {resolvedWidth}×{resolvedHeight}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{formatBytesCompact(selectedItem.sizeBytes)}</span>
          </div>
        )}
      </div>

      {/* Main 2-Column Workspace (Bounded to viewport on desktop, natural ergonomic flow on mobile) */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12">
        {/* Live Preview Stage */}
        <section className="lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-e border-white/[0.06] bg-[#05080F]">
          {/* Stage Top Toolbar */}
          <div className="shrink-0 px-2.5 sm:px-5 py-2 bg-[#080D17] border-b border-white/[0.06] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar lg:flex-wrap">
            {/* Backdrop Preset + Quick Custom Upload + Frame Mode */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setBackdrop('checker')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    backdrop === 'checker'
                      ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>{isAr ? 'شفاف' : 'Alpha'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBackdrop('dark')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    backdrop === 'dark'
                      ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Moon className="w-3 h-3" />
                  <span>{isAr ? 'داكن' : 'Dark'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBackdrop('room')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    backdrop === 'room'
                      ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{isAr ? 'غرفة' : 'Room'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBackdrop('light')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    backdrop === 'light'
                      ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Sun className="w-3 h-3" />
                  <span>{isAr ? 'فاتح' : 'Light'}</span>
                </button>
                {customBg && (
                  <button
                    type="button"
                    onClick={() => setBackdrop('custom')}
                    className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      backdrop === 'custom'
                        ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <ImageIcon className="w-3 h-3" />
                    <span>{isAr ? 'خلفيتي' : 'Custom'}</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => bgInputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                title={isAr ? 'رفع خلفية معاينة' : 'Upload custom backdrop'}
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#2DD4BF]" />
                <span>{isAr ? 'خلفية' : 'BG'}</span>
              </button>

              {/* Frame Size Toggle */}
              <div className="inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setFrameMode('fit')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    frameMode === 'fit'
                      ? 'bg-white/[0.1] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>{isAr ? 'حر' : 'Fit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFrameMode('phone')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    frameMode === 'phone'
                      ? 'bg-white/[0.1] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Smartphone className="w-3 h-3" />
                  <span className="font-code">9:16</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFrameMode('square')}
                  className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    frameMode === 'square'
                      ? 'bg-white/[0.1] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Square className="w-3 h-3" />
                  <span className="font-code">1:1</span>
                </button>
              </div>
            </div>

            {/* Dual-Channel / VAP / YYEVA Channel Inspector + Mobile Stage Height Toggle */}
            <div className="flex items-center gap-1.5 shrink-0">
              {isDualType && (
                <>
                  <div className="inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5">
                    {(
                      [
                        ['composite', isAr ? 'مدمج' : 'Composite'],
                        ['side-by-side', isAr ? 'الخام' : 'Raw'],
                        ['rgb', 'RGB'],
                        ['alpha', 'Alpha'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDualInspectMode(mode)}
                        className={`h-8 sm:h-7 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                          dualInspectMode === mode
                            ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <select
                    value={dualLayout}
                    onChange={(e) => setDualLayout(e.target.value as DualChannelLayout)}
                    aria-label={isAr ? 'توزيع القنوات' : 'Channel layout'}
                    className="h-8 px-2.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-[11px] text-slate-200 focus:outline-none focus:border-[#2DD4BF]/50 cursor-pointer"
                  >
                    <option value="auto">{isAr ? 'تلقائي (Box)' : 'Auto (Box)'}</option>
                    <option value="rgb-left">RGB ← | Alpha →</option>
                    <option value="alpha-left">Alpha ← | RGB →</option>
                    <option value="rgb-top">RGB ↑ / Alpha ↓</option>
                    <option value="alpha-top">Alpha ↑ / RGB ↓</option>
                  </select>
                </>
              )}

              <button
                type="button"
                onClick={() => setMobileStageExpanded((v) => !v)}
                className="lg:hidden min-h-[34px] px-2.5 rounded-lg bg-white/[0.04] border border-white/[0.1] text-slate-300 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                title={isAr ? 'توسيع / تصغير شاشة المعاينة' : 'Expand / Collapse stage'}
                aria-label={isAr ? 'توسيع أو تصغير المعاينة' : 'Expand or collapse stage'}
              >
                {mobileStageExpanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 text-[#2DD4BF]" />
                    <span>{isAr ? 'تصغير' : 'Compact'}</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-[#2DD4BF]" />
                    <span>{isAr ? 'توسيع' : 'Expand'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Live Stage Viewport */}
          <div
            className={`relative flex items-center justify-center p-2 sm:p-5 lg:p-6 overflow-hidden bg-[#05080F] ${
              mobileStageExpanded
                ? 'h-[66vh] min-h-[390px] lg:h-auto lg:flex-1 lg:min-h-0'
                : 'h-[43vh] min-h-[280px] max-h-[380px] sm:max-h-[440px] sm:min-h-[340px] lg:max-h-none lg:min-h-0 lg:h-auto lg:flex-1'
            }`}
          >
            {/* Active Effect Frame Container (backdrop stays scoped strictly to selected frame / mobile screen) */}
            <div
              className={`relative z-10 flex items-center justify-center transition-all duration-200 ${frameBoxClass}`}
              style={stageSurfaceStyle}
            >
              {/* Custom Uploaded Background Layer Sized Strictly to Frame / Mobile Screen */}
              {backdrop === 'custom' && customBg && (
                <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
                  {customBg.kind === 'video' ? (
                    <video
                      src={customBg.url}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className={`w-full h-full ${
                        customBgFit === 'cover' ? 'object-cover' : 'object-contain'
                      }`}
                    />
                  ) : (
                    <img
                      src={customBg.url}
                      alt={customBg.name}
                      className={`w-full h-full ${
                        customBgFit === 'cover' ? 'object-cover' : 'object-contain'
                      }`}
                    />
                  )}
                  {customBgDim > 0 && (
                    <div
                      className="absolute inset-0 bg-black"
                      style={{opacity: customBgDim / 100}}
                    />
                  )}
                </div>
              )}

              {/* Simulated Voice Room Overlay */}
              {backdrop === 'room' && (
                <div
                  className="pointer-events-none absolute inset-x-3 bottom-5 z-0 flex items-center justify-center gap-2.5 opacity-40"
                  aria-hidden="true"
                >
                  {[1, 2, 3, 4].map((seat) => (
                    <div
                      key={seat}
                      className="w-10 h-10 rounded-full border border-[#2DD4BF]/40 bg-[#0D1628]/80 flex items-center justify-center text-[10px] font-code text-slate-400"
                    >
                      M{seat}
                    </div>
                  ))}
                </div>
              )}

              {/* Mobile Frame Top Speaker Notch */}
              {frameMode === 'phone' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center"
                >
                  <div className="w-20 h-3 rounded-full bg-[#090E1A]/90 border border-white/[0.1]" />
                </div>
              )}

              {/* Foreground Transparent Effect Player */}
              <div className="relative z-10 w-full h-full flex items-center justify-center">
              {!selectedItem ? (
                <div className="text-center p-6 max-w-sm space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-xl bg-[#2DD4BF]/12 border border-[#2DD4BF]/30 text-[#2DD4BF] flex items-center justify-center">
                    <Film className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-bold text-white">
                    {isAr
                      ? `اسحب ملف ${activeFormatMeta.label} إلى هنا أو ارفعه للمعاينة`
                      : `Drop a ${activeFormatMeta.label} file here to preview`}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRestoreDemo()}
                    className="h-9 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-[#5EEAD4] cursor-pointer"
                  >
                    {isAr ? 'تشغيل النموذج التفاعلي' : 'Load Interactive Demo'}
                  </button>
                </div>
              ) : selectedItem.format === 'pag' ? (
                <PagPlayer
                  item={selectedItem}
                  playing={playing}
                  loop={loop}
                  seekRequest={seekRequest}
                  restartToken={restartToken}
                  onProgress={setProgress}
                  onTelemetry={(m) => {
                    let audioBlobUrl: string | undefined;
                    if (m.audioBlob) {
                      audioBlobUrl = URL.createObjectURL(m.audioBlob);
                      createdBlobUrlsRef.current.push(audioBlobUrl);
                    }
                    updateLiveMeta(selectedItem.id, {
                      width: m.width,
                      height: m.height,
                      durationSec: m.durationSec,
                      fps: m.fps,
                      extra: `${m.numTexts}T · ${m.numImages}I · ${m.numVideos}V`,
                      hasAudio: m.hasAudio,
                      audioBlobUrl,
                    });
                  }}
                  onError={setStageError}
                />
              ) : selectedItem.format === 'svga' ? (
                <SvgaStudioPlayer
                  item={selectedItem}
                  playing={playing}
                  loop={loop}
                  seekRequest={seekRequest}
                  restartToken={restartToken}
                  onProgress={setProgress}
                  onTelemetry={(m) => updateLiveMeta(selectedItem.id, m)}
                  onError={setStageError}
                />
              ) : selectedItem.format === 'lottie' ? (
                <LottiePlayer
                  item={selectedItem}
                  playing={playing}
                  loop={loop}
                  speed={speed}
                  seekRequest={seekRequest}
                  restartToken={restartToken}
                  onProgress={setProgress}
                  onTelemetry={(m) =>
                    updateLiveMeta(selectedItem.id, {
                      ...m,
                      extra: `${m.layersCount} layers`,
                    })
                  }
                  onError={setStageError}
                />
              ) : selectedItem.format === 'vap' ||
                selectedItem.format === 'yyeva' ||
                selectedItem.format === 'dual-channel' ? (
                <DualChannelVideoPlayer
                  item={selectedItem}
                  playing={playing}
                  loop={loop}
                  muted={muted || Boolean(replacedAudio)}
                  volume={volume}
                  speed={speed}
                  inspectMode={dualInspectMode}
                  layoutOverride={dualLayout}
                  seekRequest={seekRequest}
                  restartToken={restartToken}
                  onProgress={setProgress}
                  onTelemetry={(m) => updateLiveMeta(selectedItem.id, m)}
                  onError={setStageError}
                />
              ) : selectedItem.format === 'gif' ||
                selectedItem.format === 'webp' ||
                selectedItem.format === 'apng' ? (
                <img
                  key={`${selectedItem.id}-${restartToken}`}
                  src={selectedItem.url}
                  alt={selectedItem.name}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    updateLiveMeta(selectedItem.id, {
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    });
                  }}
                  onError={() =>
                    setStageError(
                      isAr
                        ? 'تعذر فك ترميز الصورة في المتصفح'
                        : 'Browser could not decode this image file',
                    )
                  }
                  className="max-w-full max-h-full w-auto h-auto object-contain select-none"
                />
              ) : (
                <video
                  ref={videoRef}
                  key={`${selectedItem.id}-${restartToken}`}
                  src={selectedItem.url}
                  autoPlay={playing}
                  loop={loop}
                  muted={muted || Boolean(replacedAudio)}
                  playsInline
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    updateLiveMeta(selectedItem.id, {
                      width: v.videoWidth,
                      height: v.videoHeight,
                      durationSec: Number((v.duration || 0).toFixed(2)),
                    });
                  }}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    if (v.duration > 0) setProgress(v.currentTime / v.duration);
                  }}
                  onError={() =>
                    setStageError(
                      selectedItem.format === 'mov'
                        ? isAr
                          ? 'ملف MOV يستخدم ترميز QuickTime غير مدعوم مباشرة بالمتصفح. يمكنك تحويله مباشرة من لوحة "تحويل الصيغة" إلى MP4 أو Dual Channel.'
                          : 'This .mov codec is not natively playable in browser; convert it cleanly via Format Converter.'
                        : isAr
                          ? 'تعذر تشغيل ملف الفيديو'
                          : 'Could not play this video file',
                    )
                  }
                  className="max-w-full max-h-full w-auto h-auto object-contain select-none"
                />
              )}
              </div>
            </div>

            {stageError && (
              <div className="absolute bottom-4 inset-x-4 z-20 max-w-md mx-auto rounded-xl bg-rose-950/90 border border-rose-500/40 px-4 py-2.5 text-center text-xs text-rose-200 backdrop-blur-md">
                {stageError}
              </div>
            )}

            {/* Drag-Drop Stage Overlay */}
            {isDragging && (
              <div className="absolute inset-0 z-30 bg-[#05080F]/88 backdrop-blur-sm border-2 border-dashed border-[#2DD4BF] m-3 rounded-2xl flex flex-col items-center justify-center gap-3 pointer-events-none">
                <Upload className="w-10 h-10 text-[#2DD4BF]" />
                <p className="font-brand text-base font-bold text-white">
                  {isAr
                    ? 'أفلت ملفات التأثيرات هنا للتعرف التلقائي والتشغيل'
                    : 'Drop effect files here for instant detection & playback'}
                </p>
                <p className="font-code text-xs text-slate-400">
                  PAG · SVGA · Lottie · VAP · YYEVA · Dual Channel · GIF · WebP · APNG · MP4 · MOV
                </p>
              </div>
            )}
          </div>

          {/* Bottom Transport & Audio Status Strip (Always anchored in view on PC) */}
          <div className="shrink-0 px-3 sm:px-5 py-2.5 bg-[#080D17] border-t border-white/[0.06] space-y-2">
            {/* Compact Unboxed Active File Specs Line */}
            {selectedItem && (
              <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400">
                <span className="font-medium text-slate-200 truncate">
                  {selectedItem.name}
                </span>
                <div
                  className="flex items-center gap-1.5 font-code tabular-nums shrink-0"
                  dir="ltr"
                >
                  {resolvedWidth && resolvedHeight && (
                    <span>
                      {resolvedWidth}×{resolvedHeight}
                    </span>
                  )}
                  {resolvedFps ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{Math.round(resolvedFps)} FPS</span>
                    </>
                  ) : null}
                  {resolvedDuration ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{resolvedDuration}s</span>
                    </>
                  ) : null}
                  {activeSvgaPartCount ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#5EEAD4]">
                        {activeSvgaPartCount} {isAr ? 'قطعة' : 'parts'}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              {!isImageAnim && (
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  className="min-h-[40px] min-w-[40px] sm:h-9 sm:w-9 rounded-lg accent-gradient-bg text-[#04120F] flex items-center justify-center cursor-pointer shrink-0"
                  aria-label={playing ? 'Pause' : 'Play'}
                >
                  {playing ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleRestart}
                className="min-h-[40px] sm:h-9 px-2.5 sm:px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                aria-label={isAr ? 'إعادة' : 'Restart'}
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#2DD4BF]" />
                <span className="hidden sm:inline">{isAr ? 'إعادة' : 'Restart'}</span>
              </button>

              {!isImageAnim && (
                <button
                  type="button"
                  onClick={() => setLoop((l) => !l)}
                  className={`min-h-[40px] sm:h-9 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 ${
                    loop
                      ? 'bg-[#2DD4BF]/15 border-[#2DD4BF]/40 text-[#5EEAD4]'
                      : 'bg-white/[0.04] border-white/[0.08] text-slate-400'
                  }`}
                  aria-label={isAr ? 'تكرار' : 'Loop'}
                >
                  <Repeat className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{isAr ? 'تكرار' : 'Loop'}</span>
                </button>
              )}

              {/* Timeline Scrubber */}
              {!isImageAnim ? (
                <div className="flex-1 min-w-[80px] flex items-center gap-2" dir="ltr">
                  <input
                    type="range"
                    min={0}
                    max={1000}
                    value={Math.round(progress * 1000)}
                    onChange={(e) => handleScrub(Number(e.target.value) / 1000)}
                    aria-label="Timeline progress"
                    className="w-full accent-[#2DD4BF] cursor-pointer"
                  />
                  <span className="font-code text-[11px] text-slate-400 tabular-nums w-9 text-right shrink-0">
                    {Math.round(progress * 100)}%
                  </span>
                </div>
              ) : (
                <div className="flex-1 text-[11px] sm:text-xs text-slate-400 truncate">
                  {isAr
                    ? 'تشغيل مباشر للصورة المتحركة بالشفافية'
                    : 'Animated image playback with alpha transparency'}
                </div>
              )}

              {/* Playback Speed (Mobile Cycle + Desktop Segmented) */}
              {isSpeedCapable && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const opts = [0.5, 1, 1.5, 2];
                      const next = opts[(opts.indexOf(speed) + 1) % opts.length];
                      setSpeed(next);
                    }}
                    className="sm:hidden min-h-[40px] px-2.5 rounded-lg bg-[#05080F] border border-white/[0.1] font-code text-[11px] font-bold text-[#5EEAD4] tabular-nums shrink-0 cursor-pointer"
                    title={isAr ? 'تبديل سرعة التشغيل' : 'Cycle playback speed'}
                  >
                    {speed}x
                  </button>

                  <div className="hidden sm:inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5 shrink-0">
                    {[0.5, 1, 1.5, 2].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSpeed(s)}
                        className={`h-7 px-2 rounded-md font-code text-[11px] font-semibold cursor-pointer ${
                          speed === s
                            ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Unified Audio Presence & Quick Control Strip */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05] text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className={`min-h-[38px] sm:h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer max-w-[175px] sm:max-w-none ${
                    muted
                      ? 'bg-white/[0.04] border-white/[0.08] text-slate-400'
                      : detectedHasAudio || replacedAudio
                        ? 'bg-[#2DD4BF]/15 border-[#2DD4BF]/40 text-[#5EEAD4]'
                        : 'bg-white/[0.04] border-white/[0.08] text-slate-300'
                  }`}
                >
                  {muted ? (
                    <VolumeX className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                  )}
                  <span className="font-medium truncate text-[11px] sm:text-xs">
                    {replacedAudio
                      ? isAr
                        ? `بديل: ${replacedAudio.name}`
                        : `Custom: ${replacedAudio.name}`
                      : probingId === selectedItem?.id
                        ? isAr
                          ? 'فحص الصوت...'
                          : 'Checking...'
                        : detectedHasAudio
                          ? isAr
                            ? `صوت أصلي${activeProbe?.audioCodec ? ` (${activeProbe.audioCodec.toUpperCase()})` : ''}`
                            : `Audio (${activeProbe?.audioCodec?.toUpperCase() || 'On'})`
                          : isAr
                            ? 'بدون صوت'
                            : 'No audio'}
                  </span>
                </button>

                {(detectedHasAudio || replacedAudio) && (
                  <div className="hidden sm:flex items-center gap-2 w-28" dir="ltr">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={muted ? 0 : Math.round(volume * 100)}
                      onChange={(e) => {
                        const val = Number(e.target.value) / 100;
                        setVolume(val);
                        if (val > 0 && muted) setMuted(false);
                        if (val === 0) setMuted(true);
                      }}
                      aria-label="Audio volume"
                      className="w-full accent-[#2DD4BF] cursor-pointer"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="min-h-[38px] sm:h-8 px-2.5 sm:px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] sm:text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileAudio className="w-3.5 h-3.5 text-[#2DD4BF]" />
                  <span>{isAr ? 'استبدال الصوت' : 'Replace Audio'}</span>
                </button>
                {replacedAudio && (
                  <button
                    type="button"
                    onClick={() => setReplacedAudio(null)}
                    className="min-h-[38px] sm:h-8 px-2.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-300 cursor-pointer whitespace-nowrap"
                  >
                    {isAr ? 'إزالة' : 'Clear'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Right Detailed Studio Control Panel (4 Clean Mobile-First Tabs) */}
        <aside className="lg:col-span-5 xl:col-span-4 bg-[#070B14] flex flex-col min-h-0">
          {/* 4 Thumb-Friendly Studio Workspace Tabs */}
          <div className="shrink-0 p-2 sm:p-3 border-b border-white/[0.06] bg-[#060912]">
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#0A101B] p-1 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setSideTab('convert')}
                className={`min-h-[44px] sm:h-10 px-1 sm:px-2 rounded-lg text-[10px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  sideTab === 'convert'
                    ? 'accent-gradient-bg text-[#04120F]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'تحويل' : 'Convert'}</span>
              </button>

              <button
                type="button"
                onClick={() => setSideTab('svga-parts')}
                className={`min-h-[44px] sm:h-10 px-1 sm:px-2 rounded-lg text-[10px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  sideTab === 'svga-parts'
                    ? 'accent-gradient-bg text-[#04120F]'
                    : activeFormat === 'svga'
                      ? 'text-[#5EEAD4] hover:text-white'
                      : 'text-slate-300 hover:text-white'
                }`}
              >
                <Puzzle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-full">
                  {isAr ? 'قطع SVGA' : 'SVGA'}
                  {activeSvgaPartCount ? ` (${activeSvgaPartCount})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSideTab('audio-bg')}
                className={`min-h-[44px] sm:h-10 px-1 sm:px-2 rounded-lg text-[10px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  sideTab === 'audio-bg'
                    ? 'accent-gradient-bg text-[#04120F]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'خلفية/صوت' : 'Audio/BG'}</span>
              </button>

              <button
                type="button"
                onClick={() => setSideTab('files')}
                className={`min-h-[44px] sm:h-10 px-1 sm:px-2 rounded-lg text-[10px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  sideTab === 'files'
                    ? 'accent-gradient-bg text-[#04120F]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'الملفات' : 'Files'}</span>
              </button>
            </div>
          </div>

          {sideTab === 'svga-parts' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <SvgaPartsPanel
                item={selectedItem?.format === 'svga' ? selectedItem : null}
                lang={lang}
                isLicensed={license.activated}
                onApplyModifiedSvga={handleApplyModifiedSvga}
                onExportModifiedSvga={handleExportModifiedSvga}
                onNotify={onNotify}
              />
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 space-y-5">
            {/* TAB 1: FORMAT CONVERTER */}
            {sideTab === 'convert' && (
              <div className="space-y-4">
                {/* From -> To Visual Summary */}
                <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] text-slate-500 block">
                      {isAr ? 'الصيغة الحالية' : 'Source'}
                    </span>
                    <span className="font-code text-sm font-bold text-white">
                      {activeFormatMeta.label}
                    </span>
                  </div>
                  <ArrowRightLeft className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                  <div className="text-end">
                    <span className="text-[10px] text-slate-500 block">
                      {targetFormat === activeFormat
                        ? isAr
                          ? 'ضغط بنفس الصيغة'
                          : 'Compress Same Format'
                        : isAr
                          ? 'التحويل إلى'
                          : 'Target'}
                    </span>
                    <span className="font-code text-sm font-bold text-[#5EEAD4]">
                      {selectedTargetOption.label}
                    </span>
                  </div>
                </div>

                {/* Detected VAP / YYEVA Atom Readout */}
                {(selectedItem?.dualBoxMeta || activeFormat === 'vap' || activeFormat === 'yyeva') && (
                  <div className="rounded-lg bg-[#060B15] border border-[#2DD4BF]/25 px-3 py-2 text-[11px] flex items-center justify-between gap-2">
                    <span className="text-slate-300 font-medium">
                      {selectedItem?.dualBoxMeta?.kind === 'vapc' || activeFormat === 'vap'
                        ? isAr
                          ? 'حاوية VAP (صندوق vapc)'
                          : 'VAP Atom (vapc)'
                        : isAr
                          ? 'حاوية YYEVA (صندوق yyeva)'
                          : 'YYEVA Atom (yyeva)'}
                    </span>
                    <span className="font-code text-[10px] text-[#5EEAD4]" dir="ltr">
                      {selectedItem?.dualBoxMeta
                        ? `RGB ${selectedItem.dualBoxMeta.rgbFrame[2]}×${selectedItem.dualBoxMeta.rgbFrame[3]} + Alpha ${selectedItem.dualBoxMeta.alphaFrame[2]}×${selectedItem.dualBoxMeta.alphaFrame[3]}`
                        : isAr
                          ? 'جاهز للتحويل المتبادل'
                          : 'Ready'}
                    </span>
                  </div>
                )}

                {/* Target Format Grid (supports both cross-format conversion & same-format compression) */}
                <div className="space-y-2">
                  <p className="text-xs font-bold text-slate-200">
                    {isAr
                      ? 'اختر صيغة التصدير أو الضغط'
                      : 'Select Export / Compression Format'}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {CONVERT_TARGET_OPTIONS.map((opt) => {
                      const active = opt.id === targetFormat;
                      const isSameFmt = opt.id === activeFormat;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTargetFormat(opt.id)}
                          className={`p-2.5 rounded-xl border text-start transition-all cursor-pointer ${
                            active
                              ? 'bg-[#2DD4BF]/14 border-[#2DD4BF]/55 text-white shadow-[0_0_14px_rgba(45,212,191,0.12)]'
                              : 'bg-[#0A101B] border-white/[0.07] text-slate-300 hover:border-white/[0.2]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-code text-xs font-bold">{opt.label}</span>
                            {active && <Check className="w-3.5 h-3.5 text-[#2DD4BF]" />}
                          </div>
                          <span className="font-code text-[10px] text-slate-500 block mt-0.5">
                            {isSameFmt
                              ? isAr
                                ? `${opt.ext} · ضغط`
                                : `${opt.ext} · Compress`
                              : opt.ext}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed pt-1">
                    {isAr ? selectedTargetOption.descAr : selectedTargetOption.descEn}
                  </p>
                </div>

                {/* Timing, Compression & Scale Controls */}
                <div className="rounded-xl bg-[#0A101B] border border-white/[0.07] p-3.5 space-y-3.5">
                  {/* Original Timing Lock */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-200">
                        {isAr ? 'المدة والإطارات (Timing)' : 'Duration & FPS'}
                      </span>
                      <span className="font-code text-[11px] text-[#5EEAD4] tabular-nums">
                        {resolvedDuration ? `${resolvedDuration}s` : 'Auto'}
                        {resolvedFps ? ` · ${Math.round(resolvedFps)} FPS` : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5">
                      <button
                        type="button"
                        onClick={() => setConvertFpsMode('original')}
                        className={`h-7 px-2 rounded-md text-[11px] font-semibold cursor-pointer ${
                          convertFpsMode === 'original'
                            ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {isAr ? 'الأصلي (حفظ المدة)' : 'Original Timing'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConvertFpsMode('custom')}
                        className={`h-7 px-2 rounded-md text-[11px] font-semibold cursor-pointer ${
                          convertFpsMode === 'custom'
                            ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {isAr ? 'تعديل الفريمات' : 'Custom FPS'}
                      </button>
                    </div>

                    {convertFpsMode === 'custom' && (
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-slate-400">
                          {isAr ? 'معدل الفريمات المخصص' : 'Target FPS'}
                        </span>
                        <div className="inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5">
                          {[15, 24, 30].map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setConvertFps(f)}
                              className={`h-7 px-2.5 rounded-md font-code text-[11px] font-semibold cursor-pointer ${
                                convertFps === f
                                  ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {f}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Compression Level Across All Formats */}
                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-200">
                        {isAr ? 'ضغط حجم الملف' : 'File Compression'}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {convertCompression === 'high'
                          ? isAr
                            ? 'جودة أصلية عالية'
                            : 'Lossless / High'
                          : convertCompression === 'balanced'
                            ? isAr
                              ? 'توازن ذكي للحجم والجودة'
                              : 'Balanced'
                            : convertCompression === 'compact'
                              ? isAr
                                ? 'توفير كبير بالحجم'
                                : 'High Savings'
                              : isAr
                                ? 'أصغر حجم ممكن'
                                : 'Smallest Size'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          ['high', isAr ? 'عالي' : 'High'],
                          ['balanced', isAr ? 'متوازن' : 'Balanced'],
                          ['compact', isAr ? 'مضغوط' : 'Compact'],
                          ['ultra', isAr ? 'أقصى ضغط' : 'Ultra'],
                        ] as const
                      ).map(([lvl, label]) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setConvertCompression(lvl)}
                          className={`h-8 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            convertCompression === lvl
                              ? 'bg-[#2DD4BF]/18 border-[#2DD4BF]/50 text-[#5EEAD4]'
                              : 'bg-[#05080F] border-white/[0.08] text-slate-400 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Dimension Scale */}
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-slate-300">
                      {isAr ? 'دقة الأبعاد' : 'Resolution Scale'}
                    </span>
                    <div className="inline-flex items-center rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5">
                      {([100, 75, 50] as const).map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => setConvertScale(sc)}
                          className={`h-7 px-2.5 rounded-md font-code text-[11px] font-semibold cursor-pointer ${
                            convertScale === sc
                              ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {sc}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedTargetOption.supportsAudio && (
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-xs text-slate-300">
                        {isAr ? 'إعداد الصوت' : 'Audio Track'}
                      </span>
                      <select
                        value={convertAudioMode}
                        onChange={(e) =>
                          setConvertAudioMode(e.target.value as 'keep' | 'replace' | 'mute')
                        }
                        className="h-8 px-2.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs text-slate-200 focus:outline-none focus:border-[#2DD4BF]/50 cursor-pointer"
                      >
                        <option value="keep">
                          {isAr ? 'الاحتفاظ بالصوت الأصلي' : 'Keep original audio'}
                        </option>
                        {replacedAudio && (
                          <option value="replace">
                            {isAr ? 'دمج الصوت البديل المرفوع' : 'Use replacement audio'}
                          </option>
                        )}
                        <option value="mute">{isAr ? 'تصدير بدون صوت' : 'Export muted'}</option>
                      </select>
                    </div>
                  )}

                  {targetFormat === 'mov' && (
                    <label className="flex items-center justify-between gap-3 text-xs text-slate-300 cursor-pointer pt-1">
                      <span>{isAr ? 'تفعيل شفافية ProRes 4444 Alpha' : 'ProRes 4444 Alpha'}</span>
                      <input
                        type="checkbox"
                        checked={movAlpha}
                        onChange={(e) => setMovAlpha(e.target.checked)}
                        className="accent-[#2DD4BF] w-4 h-4 cursor-pointer"
                      />
                    </label>
                  )}
                </div>

                {/* Convert / Compress Action Button */}
                <button
                  type="button"
                  disabled={!selectedItem || isConverting}
                  onClick={() => void handleConvert()}
                  className="w-full min-h-[44px] h-11 rounded-xl accent-gradient-bg text-[#04120F] text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-[0_10px_28px_rgba(45,212,191,0.28)] disabled:opacity-45 cursor-pointer"
                >
                  {!license.activated && !isConverting ? (
                    <Lock className="w-4 h-4 stroke-[2.4]" />
                  ) : (
                    <ArrowRightLeft className="w-4 h-4 stroke-[2.4]" />
                  )}
                  <span>
                    {isConverting
                      ? isAr
                        ? 'جاري المعالجة...'
                        : 'Processing...'
                      : targetFormat === activeFormat
                        ? isAr
                          ? `ضغط ${selectedTargetOption.label} بنفس المدة`
                          : `Compress ${selectedTargetOption.label}`
                        : isAr
                          ? `تحويل وضغط إلى ${selectedTargetOption.label}`
                          : `Convert & Compress to ${selectedTargetOption.label}`}
                  </span>
                </button>

                {/* Live Progress Bar */}
                {isConverting && convertProgress && (
                  <div className="rounded-xl bg-[#0A101B] border border-[#2DD4BF]/30 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-200">{convertProgress.message}</span>
                      <span className="font-code text-[#5EEAD4] tabular-nums">
                        {convertProgress.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full accent-gradient-bg transition-all duration-300"
                        style={{width: `${convertProgress.percent}%`}}
                      />
                    </div>
                  </div>
                )}

                {/* Inline Conversion Error Banner */}
                {convertError && !isConverting && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3 flex items-start gap-2.5 text-xs text-rose-100"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="font-bold text-rose-200">
                        {isAr ? 'تعذر إتمام التحويل' : 'Conversion Error'}
                      </p>
                      <p className="text-rose-100/90 leading-relaxed break-words">
                        {convertError}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConvertError(null)}
                      aria-label={isAr ? 'إغلاق رسالة الخطأ' : 'Dismiss error'}
                      className="p-1 rounded-lg text-rose-300 hover:text-white hover:bg-rose-500/20 shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Converted File Download, Compression Stats & Instant Preview */}
                {lastConverted && !isConverting && (
                  <div className="rounded-xl bg-[#0A171C] border border-[#2DD4BF]/45 p-4 space-y-3">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#5EEAD4]">
                        {isAr ? 'تم تجهيز الملف بنجاح' : 'Output File Ready'}
                      </p>
                      <p className="font-code text-[11px] text-slate-300 truncate">
                        {lastConverted.fileName}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-code text-[11px] text-slate-300 pt-0.5">
                        {lastConverted.originalSizeBytes && lastConverted.originalSizeBytes > 0 ? (
                          <span>
                            {formatBytesCompact(lastConverted.originalSizeBytes)} ➔{' '}
                            <strong className="text-[#5EEAD4]">
                              {formatBytesCompact(lastConverted.blob.size)}
                            </strong>
                            {lastConverted.blob.size < lastConverted.originalSizeBytes && (
                              <span className="text-emerald-300 ms-1">
                                (-
                                {Math.round(
                                  (1 -
                                    lastConverted.blob.size /
                                      lastConverted.originalSizeBytes) *
                                    100,
                                )}
                                %)
                              </span>
                            )}
                          </span>
                        ) : (
                          <strong className="text-[#5EEAD4]">
                            {formatBytesCompact(lastConverted.blob.size)}
                          </strong>
                        )}
                        {lastConverted.durationSec !== undefined && (
                          <span className="text-slate-400">
                            · {lastConverted.durationSec}s
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href={lastConverted.url}
                        download={lastConverted.fileName}
                        className="h-9 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تنزيل الملف' : 'Download'}</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleOpenConvertedInStudio()}
                        className="h-9 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-[#2DD4BF]" />
                        <span>{isAr ? 'معاينة النتيجة' : 'Preview Here'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: AUDIO & CUSTOM PREVIEW BACKDROP */}
            {sideTab === 'audio-bg' && (
              <div className="space-y-5">
                {/* Audio Inspector & Replacement Card */}
                <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold text-white flex items-center gap-2">
                      <Music className="w-4 h-4 text-[#2DD4BF]" />
                      <span>{isAr ? 'الصوت المدمج واستبدال الصوت' : 'Audio Track & Replacement'}</span>
                    </h2>
                    <span
                      className={`font-code text-[11px] font-semibold ${
                        replacedAudio || detectedHasAudio ? 'text-[#5EEAD4]' : 'text-slate-500'
                      }`}
                    >
                      {replacedAudio
                        ? isAr
                          ? 'بديل نشط'
                          : 'Replaced'
                        : detectedHasAudio
                          ? isAr
                            ? 'يوجد صوت'
                            : 'Has Audio'
                          : isAr
                            ? 'صامت'
                            : 'Silent'}
                    </span>
                  </div>

                  {/* Original Audio Metadata */}
                  <div className="rounded-lg bg-[#05080F] border border-white/[0.06] p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">
                        {isAr ? 'حالة الصوت الأصلي' : 'Original Audio'}
                      </span>
                      <span className="font-code text-slate-200">
                        {probingId === selectedItem?.id
                          ? isAr
                            ? 'جاري الفحص...'
                            : 'Probing...'
                          : detectedHasAudio
                            ? [
                                activeProbe?.audioCodec?.toUpperCase() || 'AUDIO',
                                activeProbe?.audioSampleRate
                                  ? `${Math.round(activeProbe.audioSampleRate / 1000)}kHz`
                                  : null,
                                activeProbe?.audioChannels
                                  ? `${activeProbe.audioChannels}ch`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : isAr
                              ? 'لا يحتوي على مسار صوتي'
                              : 'No audio stream'}
                      </span>
                    </div>
                  </div>

                  {/* Volume Control */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">{isAr ? 'مستوى الصوت' : 'Volume'}</span>
                      <span className="font-code text-slate-200 tabular-nums">
                        {muted ? 'Muted' : `${Math.round(volume * 100)}%`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5" dir="ltr">
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 cursor-pointer"
                      >
                        {muted ? (
                          <VolumeX className="w-4 h-4 text-slate-400" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-[#2DD4BF]" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={muted ? 0 : Math.round(volume * 100)}
                        onChange={(e) => {
                          const v = Number(e.target.value) / 100;
                          setVolume(v);
                          if (v > 0 && muted) setMuted(false);
                          if (v === 0) setMuted(true);
                        }}
                        className="flex-1 accent-[#2DD4BF] cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Upload Replacement Audio */}
                  <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                    <button
                      type="button"
                      onClick={() => audioInputRef.current?.click()}
                      className="w-full h-10 rounded-xl bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/40 text-xs font-bold text-[#5EEAD4] inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <FileAudio className="w-4 h-4" />
                      <span>
                        {replacedAudio
                          ? isAr
                            ? 'تغيير ملف الصوت البديل'
                            : 'Change Replacement Audio'
                          : isAr
                            ? 'رفع صوت جديد لاستبدال الصوت'
                            : 'Upload Replacement Audio'}
                      </span>
                    </button>

                    {replacedAudio && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#05080F] border border-[#2DD4BF]/30">
                          <span className="text-xs text-slate-200 truncate">
                            {replacedAudio.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => setReplacedAudio(null)}
                            className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                          >
                            {isAr ? 'استعادة الأصلي' : 'Reset'}
                          </button>
                        </div>

                        {canSameFormatAudioExport && (
                          <button
                            type="button"
                            disabled={isConverting}
                            onClick={() => {
                              setSideTab('convert');
                              void handleConvert(activeFormat as ConvertTargetId);
                            }}
                            className="w-full h-9 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>
                              {isAr
                                ? `حفظ ${activeFormatMeta.label} بالصوت الجديد`
                                : `Export ${activeFormatMeta.label} with New Audio`}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Custom Preview Backdrop Card */}
                <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold text-white flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-[#2DD4BF]" />
                      <span>{isAr ? 'خلفية معاينة وراء الهدية' : 'Custom Preview Backdrop'}</span>
                    </h2>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">
                    {isAr
                      ? 'ارفع صورة غرفة صوت أو فيديو خلفية لمشاهدة شكل الهدية الشفافة فوق تطبيقك مباشرة.'
                      : 'Upload an app screenshot or video background behind the transparent effect.'}
                  </p>

                  <button
                    type="button"
                    onClick={() => bgInputRef.current?.click()}
                    className="w-full h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.12] text-xs font-bold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-[#2DD4BF]" />
                    <span>
                      {customBg
                        ? isAr
                          ? 'تغيير صورة / فيديو الخلفية'
                          : 'Change Custom Backdrop'
                        : isAr
                          ? 'رفع صورة أو فيديو خلفية'
                          : 'Upload Image / Video Backdrop'}
                    </span>
                  </button>

                  {customBg && (
                    <div className="space-y-3 pt-2 border-t border-white/[0.06]">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-300 truncate">{customBg.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomBg(null);
                            if (backdrop === 'custom') setBackdrop('checker');
                          }}
                          className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                        >
                          {isAr ? 'حذف' : 'Remove'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="text-slate-400">{isAr ? 'مقاس الخلفية' : 'Fit Mode'}</span>
                        <div className="inline-flex rounded-lg bg-[#05080F] border border-white/[0.08] p-0.5">
                          <button
                            type="button"
                            onClick={() => setCustomBgFit('cover')}
                            className={`h-7 px-2.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                              customBgFit === 'cover'
                                ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                                : 'text-slate-400'
                            }`}
                          >
                            Cover
                          </button>
                          <button
                            type="button"
                            onClick={() => setCustomBgFit('contain')}
                            className={`h-7 px-2.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                              customBgFit === 'contain'
                                ? 'bg-[#2DD4BF]/20 text-[#5EEAD4]'
                                : 'text-slate-400'
                            }`}
                          >
                            Contain
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-400">
                            {isAr ? 'تعتيم الخلفية' : 'Backdrop Dim'}
                          </span>
                          <span className="font-code text-slate-300 tabular-nums">
                            {customBgDim}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={70}
                          value={customBgDim}
                          onChange={(e) => setCustomBgDim(Number(e.target.value))}
                          className="w-full accent-[#2DD4BF] cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: FILES QUEUE & TECHNICAL SPECS */}
            {sideTab === 'files' && (
              <div className="space-y-5">
                {/* Format Summary */}
                <div className="rounded-xl bg-[#0A101B] border border-white/[0.07] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-brand text-base font-bold text-white">
                      {activeFormatMeta.label}
                    </span>
                    <span className="font-code text-[11px] text-[#5EEAD4]">
                      {activeFormatMeta.extensions.join(' · ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {isAr ? activeFormatMeta.descriptionAr : activeFormatMeta.descriptionEn}
                  </p>
                </div>

                {/* Queue List */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold text-slate-200">
                      {isAr ? `ملفات ${activeFormatMeta.label}` : `${activeFormatMeta.label} Queue`}
                    </h2>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-[#5EEAD4] hover:text-white cursor-pointer"
                    >
                      {isAr ? '+ إضافة ملف' : '+ Add file'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {activeItems.map((item) => {
                      const isSelected = selectedItem?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border transition-colors ${
                            isSelected
                              ? 'bg-[#2DD4BF]/12 border-[#2DD4BF]/45 text-white'
                              : 'bg-[#0A101B] border-white/[0.07] text-slate-300 hover:border-white/[0.16]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedIdByFormat((prev) => ({
                                ...prev,
                                [activeFormat]: item.id,
                              }))
                            }
                            className="flex-1 min-w-0 text-start cursor-pointer"
                          >
                            <p className="text-xs font-semibold truncate">{item.name}</p>
                            <p className="font-code text-[10px] text-slate-400 mt-0.5 truncate">
                              {item.sourceKind === 'demo'
                                ? isAr
                                  ? 'نموذج تفاعلي'
                                  : 'Interactive Demo'
                                : item.sourceKind === 'library'
                                  ? isAr
                                    ? 'من المكتبة'
                                    : 'Library'
                                  : formatBytesCompact(item.sizeBytes)}
                            </p>
                          </button>

                          {!item.isBuiltInDemo && item.sourceKind !== 'library' && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(activeFormat, item.id)}
                              className="min-w-[36px] min-h-[36px] p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer shrink-0"
                              aria-label={isAr ? 'حذف العنصر' : 'Remove item'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Technical Metadata */}
                {selectedItem && (
                  <div className="rounded-xl bg-[#060912] border border-white/[0.06] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-slate-300">
                      {isAr ? 'المواصفات الفنية للملف' : 'Technical Specs'}
                    </h3>
                    <dl className="space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-slate-500">{isAr ? 'الصيغة' : 'Format'}</dt>
                        <dd className="font-code text-slate-200 font-semibold">
                          {activeFormatMeta.label}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-slate-500">{isAr ? 'الأبعاد' : 'Dimensions'}</dt>
                        <dd className="font-code text-slate-200 tabular-nums" dir="ltr">
                          {resolvedWidth && resolvedHeight
                            ? `${resolvedWidth} × ${resolvedHeight}`
                            : '—'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-slate-500">{isAr ? 'الحجم' : 'File Size'}</dt>
                        <dd className="font-code text-slate-200 tabular-nums" dir="ltr">
                          {formatBytesCompact(selectedItem.sizeBytes)}
                        </dd>
                      </div>
                      {(resolvedDuration !== undefined || resolvedFps !== undefined) && (
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-slate-500">{isAr ? 'المدة / الإطارات' : 'Timing'}</dt>
                          <dd className="font-code text-slate-200 tabular-nums" dir="ltr">
                            {[
                              resolvedDuration ? `${resolvedDuration}s` : null,
                              resolvedFps ? `${Math.round(resolvedFps)}fps` : null,
                              resolvedFrames ? `${resolvedFrames}f` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </dd>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-slate-500">{isAr ? 'الشفافية' : 'Alpha'}</dt>
                        <dd className="text-[#5EEAD4] font-medium text-end">
                          {isAr ? activeFormatMeta.alphaSupport : activeFormatMeta.alphaSupportEn}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-slate-500">{isAr ? 'الصوت' : 'Audio'}</dt>
                        <dd className="text-slate-200 font-medium text-end">
                          {replacedAudio
                            ? isAr
                              ? `بديل: ${replacedAudio.name}`
                              : `Custom: ${replacedAudio.name}`
                            : detectedHasAudio
                              ? isAr
                                ? 'يوجد صوت أصلي'
                                : 'Original audio present'
                              : isAr
                                ? 'بدون صوت'
                                : 'No audio'}
                        </dd>
                      </div>
                      {selectedItem.dualBoxMeta && (
                        <div
                          className="pt-2 border-t border-white/[0.05] font-code text-[10px] text-slate-400 space-y-1"
                          dir="ltr"
                        >
                          <div>RGB Rect: [{selectedItem.dualBoxMeta.rgbFrame.join(', ')}]</div>
                          <div>Alpha Rect: [{selectedItem.dualBoxMeta.alphaFrame.join(', ')}]</div>
                        </div>
                      )}
                    </dl>
                  </div>
                )}
              </div>
            )}
            </div>
          )}
        </aside>
      </div>

      {/* Auto-Activating License Gate Modal */}
      <ActivationGateModal
        isOpen={activationModalOpen}
        lang={lang}
        whatsappPhone={license.whatsappPhone}
        activeLicense={license}
        onClose={() => {
          pendingLicenseActionRef.current = null;
          setActivationModalOpen(false);
        }}
        onActivated={(nextLicense) => {
          setLicense(nextLicense);
          setActivationModalOpen(false);
          const pending = pendingLicenseActionRef.current;
          pendingLicenseActionRef.current = null;
          if (pending?.type === 'convert') {
            void handleConvert(pending.overrideTarget, true);
          } else if (pending?.type === 'export-svga') {
            performSvgaDownload(pending.bytes, pending.suggestedName);
          }
        }}
        onSignedOut={() => {
          setLicense((prev) => ({
            ...prev,
            activated: false,
            permanent: false,
            plan: undefined,
            expiresAt: null,
            codeMask: undefined,
            licenseToken: null,
          }));
        }}
        onNotify={onNotify}
      />

      {/* Optional Account Login / Profile Modal */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#0A101B] border border-[#2DD4BF]/35 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-[#2DD4BF]" />
                <h2 className="font-brand text-sm sm:text-base font-bold text-white">
                  {firebaseUser
                    ? isAr
                      ? 'حساب المستخدم'
                      : 'User Account'
                    : isAr
                      ? 'تسجيل الدخول / إنشاء حساب'
                      : 'Sign In / Create Account'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="min-w-[36px] min-h-[36px] rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {firebaseUser ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-[#05080F] border border-white/[0.1] p-4 space-y-1.5">
                    {firebaseUser.displayName && (
                      <p className="text-sm font-bold text-white">{firebaseUser.displayName}</p>
                    )}
                    <p className="font-code text-xs text-[#5EEAD4]" dir="ltr">
                      {firebaseUser.email}
                    </p>
                    <p className="text-[11px] text-slate-400 pt-1">
                      {license.activated
                        ? license.permanent
                          ? isAr
                            ? 'حالة الاشتراك: تفعيل دائم (مدى الحياة)'
                            : 'Subscription: Lifetime'
                          : isAr
                            ? 'حالة الاشتراك: اشتراك شهري نشط'
                            : 'Subscription: Active Monthly Plan'
                        : isAr
                          ? 'حالة الاشتراك: غير مفعّل بعد — يمكنك إدخال كود التفعيل عند الرغبة'
                          : 'Subscription: Not activated yet'}
                    </p>
                  </div>

                  {!license.activated && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthModalOpen(false);
                        setActivationModalOpen(true);
                      }}
                      className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>{isAr ? 'تفعيل الاشتراك الآن' : 'Activate Subscription'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      await signOutFirebase();
                      setAuthModalOpen(false);
                      onNotify('info', isAr ? 'تم تسجيل الخروج من الحساب' : 'Signed out');
                    }}
                    className="w-full h-10 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-bold text-rose-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تسجيل الخروج' : 'Sign Out'}</span>
                  </button>
                </div>
              ) : (
                <AuthFormView
                  mode="customer"
                  lang={lang}
                  currentUser={firebaseUser}
                  onSuccess={() => setAuthModalOpen(false)}
                  onNotify={onNotify}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Admin Activation Codes Manager Modal */}
      <AdminCodesModal
        isOpen={adminModalOpen}
        lang={lang}
        isDevMode={isDevMode}
        onClose={() => setAdminModalOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}

import fs from 'fs';
import path from 'path';
import type {GiftFormat, MergedGiftEntry} from '../src/types/gift.ts';

function inferGiftFormatServer(fileOrUrl?: string | null, explicitFormat?: string | null): GiftFormat {
  const clean = (fileOrUrl || '').split(/[?#]/)[0].trim().toLowerCase();
  if (clean.endsWith('.svga')) return 'svga';
  if (clean.endsWith('.webp')) return 'webp';
  if (clean.endsWith('.png')) return 'png';
  if (clean.endsWith('.mp4')) return 'mp4';
  const exp = (explicitFormat || '').trim().toLowerCase();
  if (exp === 'svga' || exp === 'webp' || exp === 'png' || exp === 'mp4') return exp;
  return 'mp4';
}

export const GIFTS_PER_PART_LIMIT = 300;
const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;

export interface ShardRange {
  partIndex: number;
  partId: string;
  start: number;
  end: number;
  count: number;
}

export interface GiftShardSummary {
  partId: string;
  folderPath: string;
  publicJsonPath: string;
  count: number;
  firstId: string | null;
  lastId: string | null;
}

export function computeBalancedShardRanges(
  totalCount: number,
  maxPerPart = GIFTS_PER_PART_LIMIT,
): ShardRange[] {
  if (totalCount <= 0) return [];
  const safeLimit = Math.max(1, Math.floor(maxPerPart));
  const numParts = Math.max(1, Math.ceil(totalCount / safeLimit));
  const baseCount = Math.floor(totalCount / numParts);
  const remainder = totalCount % numParts;

  const ranges: ShardRange[] = [];
  let offset = 0;
  for (let i = 0; i < numParts; i += 1) {
    const count = baseCount + (i < remainder ? 1 : 0);
    const partIndex = i + 1;
    const partId = `part-${String(partIndex).padStart(2, '0')}`;
    ranges.push({
      partIndex,
      partId,
      start: offset,
      end: offset + count,
      count,
    });
    offset += count;
  }
  return ranges;
}

function atomicWriteText(filePath: string, content: string) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, {recursive: true});
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function removeTargetSafe(targetPath: string) {
  try {
    if (fs.existsSync(targetPath)) {
      fs.rmSync(targetPath, {recursive: true, force: true});
    }
  } catch {
    // Ignore cleanup errors
  }
}

function entryToTupleRow(entry: MergedGiftEntry, directFile: string, isLocal: boolean): string {
  const flags = (entry.featured ? 1 : 0) | (isLocal ? 2 : 0);
  return `  [${JSON.stringify(entry.id)},${JSON.stringify(entry.name)},${JSON.stringify(entry.categoryId || 'animated-gifts')},${JSON.stringify(directFile)},${Number(entry.size || 0)},${Number(entry.duration || 0)},${Number(entry.width || 0)},${Number(entry.height || 0)},${JSON.stringify(entry.mergedAt || '')},${flags},${Number(entry.coverTime || 0)}],`;
}

function parseTupleLines(content: string): MergedGiftEntry[] {
  const entries: MergedGiftEntry[] = [];
  for (const rawLine of content.split('\n')) {
    const trimmed = rawLine.trim().replace(/,$/, '');
    if (!trimmed.startsWith('[')) continue;
    try {
      const tuple = JSON.parse(trimmed) as unknown[];
      if (!Array.isArray(tuple) || tuple.length < 10) continue;
      const [id, name, categoryId, file, size, duration, width, height, mergedAt, flags, coverTime] =
        tuple;
      if (typeof id !== 'string' || !GIFT_ID_REGEX.test(id)) continue;
      if (typeof file !== 'string' || !file) continue;
      const flagNum = Number(flags || 0);
      const isLocal = (flagNum & 2) !== 0 && !/^https?:\/\//i.test(file);
      entries.push({
        id,
        name: typeof name === 'string' && name ? name : id,
        format: inferGiftFormatServer(file),
        file,
        thumbnail: null,
        categoryId: typeof categoryId === 'string' && categoryId ? categoryId : 'animated-gifts',
        size: Number(size || 0),
        originalSize: Number(size || 0),
        optimized: false,
        savedPercent: 0,
        duration: Number(duration || 0),
        coverTime: Number(coverTime || 0) > 0 ? Number(coverTime) : undefined,
        width: Number(width || 0) || undefined,
        height: Number(height || 0) || undefined,
        featured: (flagNum & 1) !== 0,
        sourceType: isLocal ? 'local' : 'external',
        mergedAt: typeof mergedAt === 'string' && mergedAt ? mergedAt : new Date().toISOString(),
      });
    } catch {
      // Ignore malformed tuple line
    }
  }
  return entries;
}

function readPartJsonEntries(filePath: string): MergedGiftEntry[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is MergedGiftEntry =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            GIFT_ID_REGEX.test(item.id),
        ),
    );
  } catch {
    return null;
  }
}

export function parseShardedEmbeddedGiftsFromDisk(rootDir: string): MergedGiftEntry[] {
  const partsBaseDir = path.resolve(rootDir, 'src', 'data', 'gift-parts');
  const legacyPath = path.resolve(rootDir, 'src', 'data', 'embeddedGifts.ts');

  try {
    if (fs.existsSync(partsBaseDir)) {
      const partDirs = fs
        .readdirSync(partsBaseDir, {withFileTypes: true})
        .filter((d) => d.isDirectory() && /^part-\d{2,}$/.test(d.name))
        .map((d) => d.name)
        .sort();

      if (partDirs.length > 0) {
        const combined: MergedGiftEntry[] = [];
        const seen = new Set<string>();
        for (const partName of partDirs) {
          const jsonFile = path.resolve(partsBaseDir, partName, 'gifts.json');
          const tsFile = path.resolve(partsBaseDir, partName, 'gifts.ts');
          const partEntries =
            readPartJsonEntries(jsonFile) ??
            (fs.existsSync(tsFile) ? parseTupleLines(fs.readFileSync(tsFile, 'utf8')) : []);
          for (const entry of partEntries) {
            if (!seen.has(entry.id)) {
              seen.add(entry.id);
              combined.push(entry);
            }
          }
        }
        if (combined.length > 0) return combined;
      }
    }

    // Also inspect public/gifts-parts/*.json
    const publicPartsDir = path.resolve(rootDir, 'public', 'gifts-parts');
    if (fs.existsSync(publicPartsDir)) {
      const jsonFiles = fs
        .readdirSync(publicPartsDir)
        .filter((f) => /^part-\d{2,}\.json$/.test(f))
        .sort();
      if (jsonFiles.length > 0) {
        const combined: MergedGiftEntry[] = [];
        const seen = new Set<string>();
        for (const f of jsonFiles) {
          const entries = readPartJsonEntries(path.resolve(publicPartsDir, f)) ?? [];
          for (const entry of entries) {
            if (!seen.has(entry.id)) {
              seen.add(entry.id);
              combined.push(entry);
            }
          }
        }
        if (combined.length > 0) return combined;
      }
    }

    // Legacy single-file fallback
    if (fs.existsSync(legacyPath)) {
      const content = fs.readFileSync(legacyPath, 'utf8');
      const match = content.match(/const RAW:\s*CompactDirectTuple\[\]\s*=\s*\[([\s\S]*?)\];/);
      if (match) {
        return parseTupleLines(match[1]);
      }
    }
  } catch {
    // Ignore read errors
  }

  return [];
}

export function writeShardedGiftManifestFiles(params: {
  rootDir: string;
  entries: MergedGiftEntry[];
  filterLocalEntry?: (entry: MergedGiftEntry) => boolean;
}): GiftShardSummary[] {
  const {rootDir, entries, filterLocalEntry} = params;
  const srcDataDir = path.resolve(rootDir, 'src', 'data');
  const srcPartsBaseDir = path.resolve(srcDataDir, 'gift-parts');
  const srcEmbeddedTsPath = path.resolve(srcDataDir, 'embeddedGifts.ts');
  const publicPartsDir = path.resolve(rootDir, 'public', 'gifts-parts');

  const cleanEntries: MergedGiftEntry[] = [];
  for (const entry of entries) {
    if (!GIFT_ID_REGEX.test(entry.id)) continue;
    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    if (!isExternal && filterLocalEntry && !filterLocalEntry(entry)) {
      continue;
    }
    const format = inferGiftFormatServer(entry.file, entry.format);
    const directFile = isExternal ? entry.file : `/gifts/${entry.id}.mp4`;
    cleanEntries.push({
      ...entry,
      format,
      file: directFile,
      thumbnail: null,
      sourceType: isExternal ? 'external' : 'local',
    });
  }

  const ranges = computeBalancedShardRanges(cleanEntries.length);
  const summaries: GiftShardSummary[] = [];
  const activePartIds = new Set(ranges.map((r) => r.partId));

  fs.mkdirSync(srcPartsBaseDir, {recursive: true});
  fs.mkdirSync(publicPartsDir, {recursive: true});

  // Remove obsolete part directories / JSON files that are no longer needed
  for (const dirEntry of fs.readdirSync(srcPartsBaseDir, {withFileTypes: true})) {
    if (dirEntry.isDirectory() && !activePartIds.has(dirEntry.name)) {
      removeTargetSafe(path.resolve(srcPartsBaseDir, dirEntry.name));
    }
  }
  for (const fileName of fs.readdirSync(publicPartsDir)) {
    const match = fileName.match(/^(part-\d{2,})\.json$/);
    if (match && !activePartIds.has(match[1])) {
      removeTargetSafe(path.resolve(publicPartsDir, fileName));
    }
  }

  // Write each balanced shard folder
  for (const range of ranges) {
    const slice = cleanEntries.slice(range.start, range.end);
    const partDir = path.resolve(srcPartsBaseDir, range.partId);
    fs.mkdirSync(partDir, {recursive: true});

    const rows = slice.map((entry) => {
      const isLocal = entry.sourceType !== 'external' && !/^https?:\/\//i.test(entry.file);
      return entryToTupleRow(entry, entry.file, isLocal);
    });

    const partTsContent = [
      `// Auto-generated by AHMED GIFT LIBRARY (${range.partId} — ${slice.length} gifts).`,
      'export type CompactDirectTuple = [',
      '  string,',
      '  string,',
      '  string,',
      '  string,',
      '  number,',
      '  number,',
      '  number,',
      '  number,',
      '  string,',
      '  number,',
      '  number,',
      '];',
      '',
      'export const GIFT_PART_TUPLES: CompactDirectTuple[] = [',
      ...rows,
      '];',
      '',
    ].join('\n');

    atomicWriteText(path.resolve(partDir, 'gifts.ts'), partTsContent);
    atomicWriteText(path.resolve(partDir, 'gifts.json'), JSON.stringify(slice));
    atomicWriteText(path.resolve(publicPartsDir, `${range.partId}.json`), JSON.stringify(slice));

    summaries.push({
      partId: range.partId,
      folderPath: `src/data/gift-parts/${range.partId}`,
      publicJsonPath: `public/gifts-parts/${range.partId}.json`,
      count: slice.length,
      firstId: slice[0]?.id ?? null,
      lastId: slice[slice.length - 1]?.id ?? null,
    });
  }

  atomicWriteText(
    path.resolve(publicPartsDir, 'index.json'),
    JSON.stringify(
      {
        maxPerFolder: GIFTS_PER_PART_LIMIT,
        totalGifts: cleanEntries.length,
        totalFolders: summaries.length,
        folders: summaries,
      },
      null,
      2,
    ),
  );

  // Write barrel module src/data/embeddedGifts.ts importing all balanced shard folders
  const partImports = ranges.map((range) => {
    const varName = `PART_${String(range.partIndex).padStart(2, '0')}_TUPLES`;
    return `import {GIFT_PART_TUPLES as ${varName}} from './gift-parts/${range.partId}/gifts';`;
  });

  const spreadParts = ranges.map(
    (range) => `  ...PART_${String(range.partIndex).padStart(2, '0')}_TUPLES,`,
  );

  const embeddedBarrelLines = [
    '// Auto-generated by AHMED GIFT LIBRARY (balanced multi-folder media manifest).',
    "import type {MergedGiftEntry} from '../types/gift';",
    ...partImports,
    '',
    'export interface EmbeddedGiftEntry extends MergedGiftEntry {',
    '  embeddedVideoUrl: string;',
    '  embeddedThumbnailUrl: string | null;',
    '}',
    '',
    'export interface GiftShardMeta {',
    '  partId: string;',
    '  folderPath: string;',
    '  publicJsonPath: string;',
    '  count: number;',
    '  firstId: string | null;',
    '  lastId: string | null;',
    '}',
    '',
    `export const GIFTS_PER_FOLDER_LIMIT = ${GIFTS_PER_PART_LIMIT};`,
    '',
    `export const GIFT_PARTS_INFO: GiftShardMeta[] = ${JSON.stringify(summaries, null, 2)};`,
    '',
    'type CompactDirectTuple = [string, string, string, string, number, number, number, number, string, number, number];',
    '',
    'const RAW: CompactDirectTuple[] = [',
    ...spreadParts,
    '];',
    '',
    'export const EMBEDDED_GIFTS: EmbeddedGiftEntry[] = RAW.map(',
    '  ([id, name, categoryId, file, size, duration, width, height, mergedAt, flags, coverTime]) => {',
    "    const cleanFile = file.split(/[?#]/)[0].toLowerCase();",
    "    const format: EmbeddedGiftEntry['format'] = cleanFile.endsWith('.svga')",
    "      ? 'svga'",
    "      : cleanFile.endsWith('.webp')",
    "        ? 'webp'",
    "        : cleanFile.endsWith('.png')",
    "          ? 'png'",
    "          : 'mp4';",
    '    return {',
    '      id,',
    '      name,',
    '      format,',
    '      file,',
    '      thumbnail: null,',
    '      embeddedVideoUrl: file,',
    '      embeddedThumbnailUrl: null,',
    '      categoryId,',
    '      size,',
    '      originalSize: size,',
    '      optimized: false,',
    '      savedPercent: 0,',
    '      duration,',
    '      coverTime: coverTime > 0 ? coverTime : undefined,',
    '      width: width || undefined,',
    '      height: height || undefined,',
    '      featured: (flags & 1) !== 0,',
    "      sourceType: (flags & 2) !== 0 ? 'local' : 'external',",
    '      mergedAt,',
    '    };',
    '  },',
    ');',
    '',
  ];

  atomicWriteText(srcEmbeddedTsPath, embeddedBarrelLines.join('\n'));
  return summaries;
}

export function areEmbeddedShardsInSync(rootDir: string, entries: MergedGiftEntry[]): boolean {
  try {
    const srcPartsBaseDir = path.resolve(rootDir, 'src', 'data', 'gift-parts');
    const publicPartsDir = path.resolve(rootDir, 'public', 'gifts-parts');
    const srcEmbeddedTsPath = path.resolve(rootDir, 'src', 'data', 'embeddedGifts.ts');

    if (!fs.existsSync(srcEmbeddedTsPath)) return false;
    const barrelContent = fs.readFileSync(srcEmbeddedTsPath, 'utf8');
    if (!barrelContent.includes('export const GIFT_PARTS_INFO')) return false;
    if (barrelContent.includes('/api/stream/') || barrelContent.includes('/thumbnails/')) {
      return false;
    }

    const expectedRanges = computeBalancedShardRanges(entries.length);
    if (!fs.existsSync(srcPartsBaseDir) || !fs.existsSync(publicPartsDir)) {
      return expectedRanges.length === 0;
    }

    const existingSrcDirs = fs
      .readdirSync(srcPartsBaseDir, {withFileTypes: true})
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    const expectedIds = expectedRanges.map((r) => r.partId);
    if (existingSrcDirs.length !== expectedIds.length) return false;
    for (let i = 0; i < expectedIds.length; i += 1) {
      if (existingSrcDirs[i] !== expectedIds[i]) return false;
    }

    for (const range of expectedRanges) {
      if (!barrelContent.includes(`./gift-parts/${range.partId}/gifts`)) return false;
      const tsPath = path.resolve(srcPartsBaseDir, range.partId, 'gifts.ts');
      const jsonPath = path.resolve(srcPartsBaseDir, range.partId, 'gifts.json');
      const pubJsonPath = path.resolve(publicPartsDir, `${range.partId}.json`);
      if (!fs.existsSync(tsPath) || !fs.existsSync(jsonPath) || !fs.existsSync(pubJsonPath)) {
        return false;
      }
      const partEntries = readPartJsonEntries(jsonPath);
      const expectedSlice = entries.slice(range.start, range.end);
      if (!partEntries || partEntries.length !== expectedSlice.length) return false;
      if (
        expectedSlice.length > 0 &&
        (partEntries[0]?.id !== expectedSlice[0]?.id ||
          partEntries[partEntries.length - 1]?.id !==
            expectedSlice[expectedSlice.length - 1]?.id)
      ) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

export function getGiftShardsSummary(rootDir: string): GiftShardSummary[] {
  const indexPath = path.resolve(rootDir, 'public', 'gifts-parts', 'index.json');
  try {
    if (fs.existsSync(indexPath)) {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
        folders?: GiftShardSummary[];
      };
      if (Array.isArray(parsed.folders)) return parsed.folders;
    }
  } catch {
    // Fallback below
  }
  const entries = parseShardedEmbeddedGiftsFromDisk(rootDir);
  return computeBalancedShardRanges(entries.length).map((range) => {
    const slice = entries.slice(range.start, range.end);
    return {
      partId: range.partId,
      folderPath: `src/data/gift-parts/${range.partId}`,
      publicJsonPath: `public/gifts-parts/${range.partId}.json`,
      count: slice.length,
      firstId: slice[0]?.id ?? null,
      lastId: slice[slice.length - 1]?.id ?? null,
    };
  });
}

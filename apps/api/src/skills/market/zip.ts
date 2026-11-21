/**
 * Minimal ZIP reader implemented with Node built-ins only.
 *
 * SkillHub ships a skill as a ZIP archive whose root contains `SKILL.md` (plus
 * `_meta.json` and references). We only need to enumerate local entries and
 * inflate the Markdown file, so a dependency on system `unzip` (or a third-party
 * archive package) is unnecessary.
 *
 * The primary parser walks `PK\x03\x04` local file headers (method 0 = stored,
 * method 8 = raw deflate via `zlib.inflateRawSync`). Archives that use data
 * descriptors (sizes 0 in the local header) are read through the central
 * directory instead, which all standard ZIP writers emit.
 */
import { inflateRawSync } from 'node:zlib';

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_SIGNATURE = 0x06054b50;

const LOCAL_HEADER_MIN_BYTES = 30;
const CENTRAL_HEADER_MIN_BYTES = 46;
const END_OF_CENTRAL_MIN_BYTES = 22;

/** One file extracted from a ZIP archive. */
export interface ZipEntry {
  name: string;
  data: Buffer;
}

function findSignature(buffer: Buffer, signature: number, from = 0): number {
  const bytes = Buffer.allocUnsafe(4);
  bytes.writeUInt32LE(signature, 0);
  return buffer.indexOf(bytes, from);
}

/** Reads one entry's payload given its compression method and byte range. */
function readEntryData(
  zip: Buffer,
  method: number,
  start: number,
  end: number,
): Buffer | null {
  if (start < 0 || end < start || end > zip.length) return null;
  const compressed = zip.subarray(start, end);
  if (method === 0) return Buffer.from(compressed);
  if (method === 8) {
    try {
      return inflateRawSync(compressed);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Walks local file headers. Returns `null` when the archive cannot be parsed
 * this way (truncated header, data descriptor, unsupported method), so the
 * caller can fall back to the central directory.
 */
function readLocalEntries(zip: Buffer): ZipEntry[] | null {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + LOCAL_HEADER_MIN_BYTES <= zip.length) {
    const header = findSignature(zip, LOCAL_HEADER_SIGNATURE, offset);
    if (header < 0) break;
    if (header + LOCAL_HEADER_MIN_BYTES > zip.length) return null;

    const flags = zip.readUInt16LE(header + 6);
    const method = zip.readUInt16LE(header + 8);
    const compressedSize = zip.readUInt32LE(header + 18);
    const nameLength = zip.readUInt16LE(header + 26);
    const extraLength = zip.readUInt16LE(header + 28);
    // Bit 3 means sizes live in a trailing data descriptor, which this scan
    // cannot bound reliably; let the central-directory parser handle it.
    if ((flags & 0x08) !== 0) return null;

    const nameStart = header + LOCAL_HEADER_MIN_BYTES;
    const nameEnd = nameStart + nameLength;
    const dataStart = nameEnd + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > zip.length || dataEnd > zip.length) return null;

    const name = zip.subarray(nameStart, nameEnd).toString('utf8');
    if (name.length === 0 || /[\u0000-\u001f]/.test(name)) return null;

    const data = readEntryData(zip, method, dataStart, dataEnd);
    if (data === null) return null;

    entries.push({ name, data });
    // Advance past this entry's payload; the next local header follows unless
    // the archive has optional records between entries (then the signature
    // search below picks it up).
    offset = dataEnd;
  }
  return entries.length > 0 ? entries : null;
}

/** Parses the archive through its central directory (sizes are always present). */
function readCentralEntries(zip: Buffer): ZipEntry[] {
  const searchFrom = Math.max(0, zip.length - (END_OF_CENTRAL_MIN_BYTES + 0xffff));
  const end = findSignature(zip, END_OF_CENTRAL_SIGNATURE, searchFrom);
  if (end < 0 || end + END_OF_CENTRAL_MIN_BYTES > zip.length) return [];

  const totalEntries = zip.readUInt16LE(end + 10);
  const centralOffset = zip.readUInt32LE(end + 16);
  if (centralOffset >= zip.length) return [];

  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + CENTRAL_HEADER_MIN_BYTES > zip.length) break;
    if (zip.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE) break;

    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const nameStart = offset + CENTRAL_HEADER_MIN_BYTES;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > zip.length) break;

    const name = zip.subarray(nameStart, nameEnd).toString('utf8');
    const centralNext = nameEnd + extraLength + commentLength;

    if (localOffset + LOCAL_HEADER_MIN_BYTES <= zip.length) {
      const localNameLength = zip.readUInt16LE(localOffset + 26);
      const localExtraLength = zip.readUInt16LE(localOffset + 28);
      const dataStart =
        localOffset + LOCAL_HEADER_MIN_BYTES + localNameLength + localExtraLength;
      const data = readEntryData(zip, method, dataStart, dataStart + compressedSize);
      if (data !== null) entries.push({ name, data });
    }

    offset = centralNext;
  }
  return entries;
}

/** Enumerates every readable file in a ZIP archive. */
export function readZipEntries(zip: Buffer): ZipEntry[] {
  if (zip.length < LOCAL_HEADER_MIN_BYTES) return [];
  const local = readLocalEntries(zip);
  if (local !== null) return local;
  return readCentralEntries(zip);
}

/**
 * Extracts the skill's markdown from an archive. The shallowest `SKILL.md`
 * (normally the archive root) wins so bundled references are never preferred
 * over the instruction file.
 */
export function extractSkillMarkdown(zip: Buffer): string | null {
  const candidates = readZipEntries(zip).filter(
    (entry) => entry.name === 'SKILL.md' || entry.name.endsWith('/SKILL.md'),
  );
  if (candidates.length === 0) return null;
  candidates.sort((left, right) => left.name.length - right.name.length);
  const markdown = candidates[0].data.toString('utf8');
  return markdown.trim().length > 0 ? markdown : null;
}

/** One file of a skill package, relative to the installed skill directory. */
export interface SkillPackageFile {
  relPath: string;
  data: Buffer;
}

/** Maximum number of files in one installed skill package. */
export const PACKAGE_MAX_FILES = 1000;

/** Maximum uploaded/downloaded archive size (8 MiB). */
export const PACKAGE_MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;

/** Maximum total uncompressed size of one skill package (25 MiB). */
export const PACKAGE_MAX_BYTES = 25 * 1024 * 1024;

/** True when `relPath` is a safe relative file path inside a skill directory. */
export function isSafePackageRelPath(relPath: string): boolean {
  if (relPath.length === 0 || relPath.startsWith('/') || relPath.includes('\\')) {
    return false;
  }
  if (/[\u0000-\u001f]/.test(relPath)) return false;
  return relPath
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        !/^[A-Za-z]:$/.test(segment),
    );
}

/**
 * Extracts the complete skill package from an archive. The wrapper folder of
 * the shallowest `SKILL.md` (root level, `<name>/`, `<author>-<name>-<ver>/`,
 * ...) is stripped so files land directly in the skill directory, whose name
 * never carries an author or version. Entries outside that wrapper, unsafe
 * paths (zip slip) and archives beyond the file/byte limits are rejected.
 */
export function extractSkillPackage(zip: Buffer): SkillPackageFile[] {
  const entries = readZipEntries(zip).filter((entry) => !entry.name.endsWith('/'));
  const candidates = entries.filter(
    (entry) => entry.name === 'SKILL.md' || entry.name.endsWith('/SKILL.md'),
  );
  if (candidates.length === 0) {
    throw new Error('skill archive does not contain SKILL.md');
  }
  candidates.sort((left, right) => left.name.length - right.name.length);
  const markdownName = candidates[0].name;
  const prefix = markdownName.slice(0, markdownName.length - 'SKILL.md'.length);

  const files: SkillPackageFile[] = [];
  let totalBytes = 0;
  for (const entry of entries) {
    if (prefix !== '' && !entry.name.startsWith(prefix)) continue;
    const relPath = entry.name.slice(prefix.length);
    if (relPath.length === 0) continue;
    if (!isSafePackageRelPath(relPath)) {
      throw new Error(`skill archive entry has an unsafe path: ${relPath}`);
    }
    totalBytes += entry.data.length;
    if (totalBytes > PACKAGE_MAX_BYTES) {
      throw new Error('skill archive exceeds the 25 MiB uncompressed limit');
    }
    if (files.length >= PACKAGE_MAX_FILES) {
      throw new Error('skill archive exceeds the 1000-file limit');
    }
    files.push({ relPath, data: entry.data });
  }
  return files;
}

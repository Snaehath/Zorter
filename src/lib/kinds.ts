// File kinds, mirroring src-tauri/src/filesystem/kinds.rs (keep the lists in sync).
import { Archive, File, FileCode, FileText, Film, ImageIcon, Music, Package, Type, type LucideIcon } from 'lucide-react';
import type { FileKind } from './types';

const IMAGE = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];
const CODE = ['rs', 'py', 'js', 'jsx', 'ts', 'tsx', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rb', 'php', 'swift',
  'sh', 'ps1', 'bat', 'sql', 'css', 'scss', 'lua', 'r', 'dart', 'vue', 'svelte'];
const DOCUMENT = ['pdf', 'docx', 'pptx', 'xlsx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'md', 'markdown', 'rst', 'log', 'csv',
  'tsv', 'json', 'yaml', 'yml', 'toml', 'xml', 'ini', 'cfg', 'html', 'htm', 'tex', ...CODE];

const INSTALLER = ['exe', 'msi', 'msix', 'appx', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'apk'];
const ARCHIVE = ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'cab', 'iso'];
const VIDEO = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg'];
const AUDIO = ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus'];
const FONT = ['ttf', 'otf', 'woff', 'woff2'];

export function extOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function kindOfPath(path: string): FileKind {
  const ext = extOf(path);
  if (IMAGE.includes(ext)) return 'image';
  if (DOCUMENT.includes(ext)) return 'document';
  return 'other';
}

/** Icon shown in place of a thumbnail for files that aren't images. */
export function fileIcon(path: string): LucideIcon {
  const ext = extOf(path);
  if (IMAGE.includes(ext)) return ImageIcon;
  if (CODE.includes(ext)) return FileCode;
  if (DOCUMENT.includes(ext)) return FileText;
  if (INSTALLER.includes(ext)) return Package;
  if (ARCHIVE.includes(ext)) return Archive;
  if (VIDEO.includes(ext)) return Film;
  if (AUDIO.includes(ext)) return Music;
  if (FONT.includes(ext)) return Type;
  return File;
}

export const KINDS: { kind: FileKind; label: string; one: string; hint: string; icon: LucideIcon }[] = [
  { kind: 'image', label: 'Images', one: 'image', hint: 'Described, tagged and named by your vision model', icon: ImageIcon },
  { kind: 'document', label: 'Documents', one: 'document', hint: 'PDF, Office, text and code — summarized by your document model', icon: FileText },
  { kind: 'other', label: 'Other files', one: 'file', hint: 'Apps, archives, video, audio… sorted by type instantly, no AI', icon: Package },
];

const KINDS_KEY = 'zorter.analyzeKinds';

export function loadKinds(): FileKind[] {
  try {
    const v = JSON.parse(localStorage.getItem(KINDS_KEY) ?? 'null') as unknown;
    if (Array.isArray(v)) return KINDS.map((k) => k.kind).filter((k) => v.includes(k));
  } catch {
    /* fall through to the default */
  }
  return KINDS.map((k) => k.kind);
}

export function saveKinds(kinds: FileKind[]): void {
  try {
    localStorage.setItem(KINDS_KEY, JSON.stringify(kinds));
  } catch {
    /* storage unavailable: choice isn't remembered */
  }
}

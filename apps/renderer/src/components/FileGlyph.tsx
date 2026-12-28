/** Shared artwork for the three file views, search, tabs and the path bar. */
import { Braces, CodeXml, FileText, Grid2X2, Music2, Package, Play, Presentation, Type } from 'lucide-react';

const folderUrl = new URL('./folder.svg', import.meta.url).href;
const documentUrl = new URL('./document.svg', import.meta.url).href;
const imageUrl = new URL('./image.svg', import.meta.url).href;

export function FolderGlyph({ size = 20 }: { size?: number }) {
  return <img className="file-glyph file-icon-folder" width={size} height={size} src={folderUrl} alt="" draggable={false} />;
}

const types = [
  { name: 'pdf', color: '#ef4246', icon: FileText, exts: ['pdf'] },
  { name: 'doc', color: '#2881ed', icon: FileText, exts: ['doc', 'docx', 'odt', 'rtf', 'pages', 'md', 'markdown'] },
  { name: 'sheet', color: '#23a565', icon: Grid2X2, exts: ['xlsx', 'xls', 'csv', 'numbers', 'ods'] },
  { name: 'slides', color: '#f57730', icon: Presentation, exts: ['pptx', 'ppt', 'key', 'odp'] },
  { name: 'image', color: '#319df3', icon: null, exts: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'heic', 'avif', 'tiff', 'tif'] },
  { name: 'video', color: '#955aee', icon: Play, exts: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v'] },
  { name: 'audio', color: '#f2386b', icon: Music2, exts: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'] },
  { name: 'archive', color: '#bf7f34', icon: null, exts: ['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'bz2', 'xz'] },
  { name: 'exec', color: '#74869b', icon: Package, exts: ['exe', 'msi', 'dmg', 'app', 'pkg', 'deb'] },
  { name: 'code', color: '#5161da', icon: CodeXml, exts: ['js', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'c', 'cpp', 'h', 'hpp', 'css', 'scss', 'html', 'php', 'rb', 'swift', 'kt', 'sql', 'sh'] },
  { name: 'data', color: '#df8829', icon: Braces, exts: ['json', 'xml', 'yaml', 'yml', 'toml'] },
  { name: 'font', color: '#586683', icon: Type, exts: ['otf', 'ttf', 'woff', 'woff2'] },
  { name: 'text', color: '#8c99aa', icon: null, exts: ['txt', 'log'] },
];
const byExtension = new Map(types.flatMap(type => type.exts.map(ext => ['.' + ext, type] as const)));

export function FileGlyph({ ext, size = 20, large = false }: { ext: string; size?: number; large?: boolean }) {
  const kind = byExtension.get(ext.toLowerCase());
  const Glyph = kind?.icon;
  const isArchive = kind?.name === 'archive';
  // Reuse the same artwork for all image placeholders and plain files.
  // Virtual rows only mount one img instead of a tree of SVG paths.
  if (!Glyph && !isArchive) {
    return <img className={`file-glyph file-icon-${kind?.name ?? 'default'}`} width={size} height={size}
      src={kind?.name === 'image' ? imageUrl : documentUrl} draggable={false} alt="" />;
  }
  const label = ext.replace(/^\./, '').toUpperCase();
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40"
      className={`file-glyph file-icon-${kind?.name ?? 'default'}`}>
      <path d="M9 2H24L34 12V35Q34 38 31 38H9Q6 38 6 35V5Q6 2 9 2Z"
        fill={isArchive ? '#ffe3ad' : '#fbfdff'} stroke={isArchive ? '#cd9758' : '#a7b2c1'} strokeWidth="1.25" />
      <path d="M24 2V9Q24 12 27 12H34" fill={isArchive ? '#f5bd60' : '#d7e4f4'} stroke={isArchive ? '#cd9758' : '#a7b2c1'} strokeLinejoin="round" />
      {isArchive ? (
        <g fill="#9b6331">
          <path d="M14 2H21V24H14Z" opacity=".24" />
          <path d="M14 2h4v3h-4zm3 3h4v3h-4zm-3 3h4v3h-4zm3 3h4v3h-4zm-3 3h4v3h-4zm3 3h4v3h-4z" />
          <rect x="13" y="20" width="9" height="12" rx="3" /><rect x="15" y="25" width="5" height="5" rx="2" fill="#ffeecf" />
        </g>
      ) : Glyph && (
        <g>
          <rect x="2" y="12" width="27" height="23" rx="5" fill={kind.color} />
          {large && label.length <= 4 && ['pdf', 'doc', 'sheet', 'slides'].includes(kind.name)
            ? <text x="15.5" y="27" fontFamily="Arial,sans-serif" textAnchor="middle" fontWeight="bold" fontSize={label.length > 3 ? 7.5 : 9} fill="#fff">{label}</text>
            : <Glyph x="5" y="13" width="21" height="21" color="#fff" strokeWidth={2.35} />}
        </g>
      )}
    </svg>
  );
}

import { uiText } from '@tabula/core/locale';
import { Cloud } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { FsEntry } from '@tabula/bridge';
import { FolderGlyph, FileGlyph } from '../../../components/FileGlyph';
import { useFileStore } from '../../../stores/file-store';
import { isThumbnailable } from '../../../stores/file/thumbnail-slice';

type ThumbProps = { entry: FsEntry; variant: 'row' | 'grid' };

function FileIcon({ entry, variant }: ThumbProps) {
  return <span className={variant === 'grid' ? 'grid-icon' : 'row-icon'}>
    {entry.isDirectory ? <FolderGlyph /> : <FileGlyph ext={entry.ext} large={variant === 'grid'} />}
  </span>;
}

// Only image rows need an effect. The parent keys this component by file version.
function ImageThumb({ entry, variant }: ThumbProps) {
  // Virtual rows remount as we scroll. Skip the placeholder for a cached
  // version. Keep the effect below so actual views still refresh the LRU.
  const [dataUrl, setDataUrl] = useState(() => useFileStore.getState().peekThumbnail(entry.path, entry.mtime));
  useEffect(() => {
    let active = true;
    void useFileStore.getState().loadThumbnail(entry.path, entry.mtime).then(result => {
      if (active && result) setDataUrl(result.dataUrl);
    });
    return () => { active = false; };
  }, [entry.path, entry.mtime]);

  if (!dataUrl) return <FileIcon entry={entry} variant={variant} />;
  return <img className={variant === 'grid' ? 'grid-icon-thumb' : 'row-icon-thumb'}
    src={dataUrl} alt={entry.name} draggable={false} loading="lazy" decoding="async" />;
}

export const FileThumb = memo(function FileThumb({ entry, variant }: ThumbProps) {
  if (entry.cloudState === 'online') {
    return <span className={variant === 'grid' ? 'grid-icon' : 'row-icon'} title={uiText("仅在线，打开时下载")} aria-label={uiText("仅在线")}>
      <Cloud size={variant === 'grid' ? 38 : 16} color="var(--accent)"/>
    </span>;
  }
  if (entry.isDirectory && entry.customIcon) {
    return <img className={variant === 'grid' ? 'grid-icon-thumb' : 'row-icon-thumb'}
      src={entry.customIcon} alt={uiText("自定义文件夹图标")} draggable={false} />;
  }
  if (!entry.isDirectory && isThumbnailable(entry.ext)) {
    return <ImageThumb key={entry.path + ':' + entry.mtime} entry={entry} variant={variant} />;
  }
  return <FileIcon entry={entry} variant={variant} />;
});

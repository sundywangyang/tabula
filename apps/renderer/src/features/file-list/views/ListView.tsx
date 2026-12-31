import { uiText } from '@tabula/core/locale';
import { memo, useRef } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { FsEntry } from '@tabula/bridge';
import { useFileWindow } from './use-file-window';
import { getCachedTags } from '../../../stores/file/tag-cache';
import { FileThumb } from './FileThumb';
import { RenameInput } from './RenameInput';
import {
  computeOverlayStyle,
  displayName,
  FILE_DRAG_HINT,
  formatSize,
  formatDate,
  type FileViewProps,
} from './shared';

/** List and details share the same scrolling surface, keyed rows and thumbnails. */
export function ListView({
  details = false,
  entries,
  groupBy,
  showExtensions,
  selectedPaths,
  cursorPath,
  renameTarget,
  dropTargetPath,
  onRowClick,
  onRowDoubleClick,
  onRenameSubmit,
  onRenameCancel,
  onRowDragStart,
  onRowDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  bodyRef,
  onBodyMouseDown,
  rubberBand,
}: FileViewProps & { details?: boolean }) {
  const parentRef = useRef<HTMLDivElement | null>(null);
  const { rows, totalHeight } = useFileWindow(parentRef, entries, groupBy);
  const overlayStyle = rubberBand
    ? computeOverlayStyle(parentRef.current, rubberBand)
    : null;

  return (
    <div
      ref={(el) => {
        parentRef.current = el;
        if (bodyRef) bodyRef.current = el;
      }}
      className={(details ? 'details-view' : 'list-view') + ' file-list-body file-list-body-virtual'}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMouseDown={onBodyMouseDown}
    >
      {overlayStyle && <div className="rubber-band-rect" style={overlayStyle} />}
      <div
        style={{
          height: `${totalHeight}px`,
          position: 'relative',
          width: '100%',
        }}
      >
        {rows.map((row) => {
          if (row.header) {
            return (
              <div
                key={'header-' + row.header}
                className="file-list-group-header"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  transform: `translateY(${row.top}px)`,
                  height: `${row.height}px`,
                }}
              >
                <span className="group-header-label">{row.header}</span>
              </div>
            );
          }
          const entry = row.entries[0];
          return (
            <FileRow
              key={entry.path}
              details={details}
              entry={entry}
              tags={getCachedTags(entry.path)}
              top={row.top}
              height={row.height}
              showExtensions={showExtensions}
              selected={selectedPaths.has(entry.path)}
              cursor={cursorPath === entry.path}
              renaming={renameTarget === entry.path}
              dropTarget={dropTargetPath === entry.path}
              onClick={onRowClick}
              onDoubleClick={onRowDoubleClick}
              onRenameSubmit={onRenameSubmit}
              onRenameCancel={onRenameCancel}
              onDragStart={onRowDragStart}
              onDragEnd={onRowDragEnd}
            />
          );
        })}
      </div>
    </div>
  );
}

interface RowProps {
  details: boolean;
  entry: FsEntry;
  tags: string[];
  top: number;
  height: number;
  showExtensions: boolean;
  selected: boolean;
  cursor: boolean;
  renaming: boolean;
  dropTarget: boolean;
  onClick: (entry: FsEntry, e: ReactMouseEvent<HTMLDivElement>) => void;
  onDoubleClick: (entry: FsEntry) => void;
  onRenameSubmit: (oldPath: string, newName: string) => Promise<{ ok: boolean; error?: string; }>;
  onRenameCancel: () => void;
  onDragStart: (entry: FsEntry, e: ReactDragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}

const FileRow = memo(function FileRow({
  details,
  entry,
  tags,
  top,
  height,
  showExtensions,
  selected,
  cursor,
  renaming,
  dropTarget,
  onClick,
  onDoubleClick,
  onRenameSubmit,
  onRenameCancel,
  onDragStart,
  onDragEnd,
}: RowProps) {
  return (
    <div
      style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${top}px)`, height }}
      className={`file-list-row ${details ? '' : 'row-list'} ${dropTarget ? 'file-drop-target' : ''} ${selected ? 'selected' : ''} ${cursor ? 'cursor' : ''}`}
      title={FILE_DRAG_HINT}
      onClick={(e) => onClick(entry, e)}
      onDoubleClick={() => onDoubleClick(entry)}
      draggable={!renaming}
      onDragStart={(e) => onDragStart(entry, e)}
      onDragEnd={onDragEnd}
      data-directory={entry.isDirectory || undefined}
      data-entry-path={entry.path}
    >
      <div className={details ? 'col col-name' : 'col col-name-full'}>
        <FileThumb entry={entry} variant="row" />
        {details && entry.cloudState && <span className="cloud-label">{entry.cloudState === 'online' ? uiText('仅在线') : uiText('本地')}</span>}
        {tags.length > 0 && (
          <span className="row-tags">
            {tags.map(tag => <span key={tag} className="row-tag-chip">{tag}</span>)}
          </span>
        )}
        {renaming ? (
          <RenameInput
            entry={entry}
            showExtensions={showExtensions}
            onSubmit={(name) => onRenameSubmit(entry.path, name)}
            onCancel={onRenameCancel}
          />
        ) : (
          <span className="row-name" title={`${entry.path}\n${FILE_DRAG_HINT}`}>
            {displayName(entry, showExtensions)}
          </span>
        )}
      </div>
      {details && <>
        <div className="col col-size">
          {entry.isDirectory ? '—' : formatSize(entry.size)}
        </div>
        <div className="col col-mtime">{formatDate(entry.mtime)}</div>
        <div className="col col-type">{entry.isDirectory ? uiText('文件夹') : entry.ext || uiText('文件')}</div>
      </>}
    </div>
  );
});

import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import type { FsEntry } from '@tabula/bridge';
import { mimeFromExt } from '../preview-formats';

type Picture = { url: string; width: number; height: number; scaled: boolean };
const zero = { x: 0, y: 0 };

export function ImageView({ entry }: { entry: FsEntry }) {
  const [picture, setPicture] = useState<Picture>();
  const [error, setError] = useState('');
  const [full, setFull] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  const [pan, setPan] = useState(zero);
  const drag = useRef<typeof zero>();
  const frame = useRef<HTMLDivElement>(null);
  const scale = zoom ?? fit;
  useEffect(() => {
    let active = true;
    let loading = true;
    let url = '';
    void window.tabula.fs.previewImage(entry.path, full).then(result => {
      loading = false;
      if (!active) return;
      if (!result.ok) throw Error(result.error.message);
      const { bytes, scaled, width, height } = result.data;
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: scaled ? 'image/png' : mimeFromExt(entry.ext) }));
      const image = new Image();
      image.onload = () => {
        if (active) setPicture({ url, scaled, width: width ?? image.naturalWidth, height: height ?? image.naturalHeight });
      };
      image.onerror = () => { if (active) setError(uiText('当前格式无法解码')); };
      image.src = url;
    }).catch(e => { if (active) setError(String(e)); });
    return () => {
      active = false;
      if (loading) void window.tabula.fs.cancelImage();
      if (url) URL.revokeObjectURL(url);
    };
  }, [entry.path, entry.mtime, full]);
  useEffect(() => {
    const el = frame.current;
    if (!picture || !el) return;
    const resize = () => setFit(Math.min(1, (el.clientWidth - 28) / picture.width, (el.clientHeight - 28) / picture.height));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [picture]);
  function magnify(value: number | null) {
    setPan(zero);
    setZoom(value === null ? null : Math.min(16, Math.max(.01, value)));
    if (value !== null && picture?.scaled && value * Math.max(picture.width, picture.height) > 1280) setFull(true);
  }
  return <>
    <div className="image-controls">
      {picture && <span>{picture.width} × {picture.height} px</span>}
      <button onClick={() => magnify(null)}>{uiText("适合窗口")}</button>
      <button disabled={!picture} onClick={() => { magnify(1); if (picture?.scaled) setFull(true); }}>{uiText("原尺寸")}</button>
      <button aria-label={uiText("缩小")} onClick={() => magnify(scale / 1.25)}>−</button>
      <output>{Math.round(scale * 100)}%</output>
      <button aria-label={uiText("放大")} onClick={() => magnify(scale * 1.25)}>＋</button>
      <small>{error || (picture?.scaled ? full ? uiText('正在加载原图…') : uiText('快速预览') : picture ? uiText('原图') : uiText('正在读取…'))}</small>
    </div>
    <div className="preview-image-wrap image-viewport" ref={frame}
      onWheel={e => magnify(scale * (e.deltaY > 0 ? .85 : 1.15))}
      onDoubleClick={() => magnify(zoom === null ? 1 : null)}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onPointerMove={e => { if (drag.current) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); }}>
      {picture && <img className="preview-image" src={picture.url} alt={entry.name}
        style={{ width: picture.width * scale, height: picture.height * scale, transform: `translate(${pan.x}px,${pan.y}px)` }} draggable={false}/>}
    </div>
  </>;
}

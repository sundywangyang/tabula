import { uiText } from '@tabula/core/locale';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock3, FolderSearch, Star, X } from 'lucide-react';
import { ResultActions } from './ResultActions';
import type { AppConfig, Tab } from '@tabula/bridge';
import { FileGlyph } from '../../components/FileGlyph';
import { Tooltip } from '../../components/Tooltip';
import { useFileStore } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { basename, parentPath, sameFilePath } from '../../stores/file/paths';
import { setCachedTags, getCachedTags } from '../../stores/file/tag-cache';
import { extOf } from '../preview/preview-formats';
import { replaceResults, getResults, HOME, togglePin, useResultStats, type SavedResults } from './library';
import './LibraryPage.css';

function useLibraryStats(paneId: string, count: number, selected = 0) {
  useEffect(() => {
    useResultStats.setState({ [paneId]: { count, selected } });
    return () => {
      const stats = { ...useResultStats.getState() };
      delete stats[paneId];
      useResultStats.setState(stats, true);
    };
  }, [paneId, count, selected]);
}

function HomeFile({ paneId, path, pinned, onRemove }: {
  paneId: string;
  path: string;
  pinned: boolean;
  onRemove?: () => void;
}) {
  const name = basename(path);
  const pinLabel = pinned ? uiText('取消固定') : uiText('固定到首页');
  return (
    <li className="home-row">
      <button className="home-file" title={path} onClick={() => void useFileStore.getState().openEntry(paneId, { path })}>
        <FileGlyph ext={extOf(name)} size={32} />
        <span className="home-file-info">
          <span>{name}</span>
          <small><bdi dir="ltr">{parentPath(path) || path}</bdi></small>
        </span>
      </button>
      <Tooltip label={uiText("定位")}>
        <button className="home-action" aria-label={uiText("定位")} onClick={() => void useFileStore.getState().revealInPane(paneId, path)}>
          <FolderSearch size={16} />
        </button>
      </Tooltip>
      <Tooltip label={pinLabel}>
        <button className="home-action" aria-label={pinLabel} aria-pressed={pinned} onClick={() => void togglePin(path)}>
          <Star size={16} fill={pinned ? 'currentColor' : 'none'} />
        </button>
      </Tooltip>
      {onRemove && (
        <Tooltip label={uiText("移除记录")}>
          <button className="home-action" aria-label={uiText("移除记录")} onClick={onRemove}><X size={16} /></button>
        </Tooltip>
      )}
    </li>
  );
}

function Home({ paneId }: { paneId: string }) {
  const [config, update] = useState<Partial<AppConfig>>({});
  useEffect(() => {
    let active = true;
    const read = () => { void window.tabula.config.all().then(s => { if (active) update(s); }); };
    read();
    window.addEventListener('focus', read);
    window.addEventListener('tabula-library-changed', read);
    return () => { active = false; window.removeEventListener('focus', read); window.removeEventListener('tabula-library-changed', read); };
  }, []);
  const save = async <K extends 'recentFiles' | 'recordRecent'>(key: K, value: AppConfig[K]) => {
    await window.tabula.config.set(key, value);
    window.dispatchEvent(new Event('tabula-library-changed'));
  };
  const pins = config.pinnedFiles ?? [];
  const recent = config.recentFiles ?? [];
  useLibraryStats(paneId, pins.length + recent.length);
  return (
    <div className="library-home">
      <section>
        <header className="home-header">
          <h2><Star size={16} />{uiText("收藏文件")}<span>{pins.length}</span></h2>
        </header>
        {pins.length ? (
          <ul>{pins.map(path => <HomeFile key={path} paneId={paneId} path={path} pinned />)}</ul>
        ) : <p>{uiText("右键点击文件，在“编辑”中选择“收藏文件”。")}</p>}
      </section>
      <section>
        <header className="home-header">
          <h2><Clock3 size={16} />{uiText("最近文件")}<span>{recent.length}</span></h2>
          <div className="home-options">
            <label title={uiText("记录最近打开的文件")}>
              <input type="checkbox" aria-label={uiText("记录最近打开的文件")} checked={config.recordRecent !== false}
                onChange={e => void save('recordRecent', e.target.checked)} />
              {uiText("记录最近文件")}
            </label>
            <button disabled={!recent.length} onClick={() => void save('recentFiles', [])}
              title={uiText("仅清空记录，保留原文件")}>{uiText("清空记录")}</button>
          </div>
        </header>
        {recent.length ? (
          <ul>{recent.map(path => (
            <HomeFile key={path} paneId={paneId} path={path} pinned={pins.some(pin => sameFilePath(pin, path))}
              onRemove={() => void save('recentFiles', recent.filter(item => item !== path))} />
          ))}</ul>
        ) : <p>{uiText("暂无最近文件。移除或清空记录不会删除文件。")}</p>}
      </section>
    </div>
  );
}

function Results({ page, paneId, collection, rerun }: { rerun?: () => void; page: SavedResults; paneId: string; collection?: boolean }) {
  const { search } = page;
  const files = useFileStore.getState();
  const ref = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState(page.selected);
  useLibraryStats(paneId, search.results.length, selection.size);
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = search.results.slice(search.page * search.pageSize, (search.page + 1) * search.pageSize);
  const fileType = { all: uiText('全部类型'), document: uiText('文档'), code: uiText('代码'), archive: uiText('压缩包'), image: uiText('图片') }[search.fileType];
  const offset = search.page;
  const [, setOffset] = useState(search.page);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollTop = page.top; }, [page, offset]);
  function turn(delta: number) {
    page.top = 0;
    page.search = { ...search, page: offset + delta };
    setOffset(n => n + 1);
  }
  function select(next: Set<string>) { page.selected = next; setSelection(next); }
  const selected = [...selection];
  async function applyTag() {
    const value = tag.trim();
    let failed = 0;
    setBusy(true);
    try {
      for (const path of selected) {
        const result = await window.tabula.tags.add(path, value).catch(() => null);
        if (!result?.ok) { failed++; continue; }
        setCachedTags(path, Array.from(new Set([...getCachedTags(path), value])));
      }
      files.showToast(uiText`标签已添加到 ${selected.length - failed} 项，失败 ${failed} 项`, failed ? 'warn' : 'success');
    } finally { setBusy(false); }
  }
  return <div className="library-page library-results">
    <strong>{search.query || uiText('按条件搜索')} · {search.results.length} {uiText("项")}{search.truncated && uiText(' · 范围受限')}</strong>
    <small>{(search.roots ?? [search.rootPath]).join(' · ')}{!collection && <> · {search.indexed ? uiText('本地索引') : search.allDepths ? uiText('所有子目录') : uiText('深度 5')} · {fileType}</>}
      {Object.entries(search.criteria ?? {}).filter(([,v]) => v !== undefined).map(([k,v]) =>
        ' · ' + ({minSize:uiText('最小字节'), maxSize:uiText('最大字节'), modifiedAfter:uiText('修改自'), modifiedBefore:uiText('修改至')}[k] ?? k) + ' ' +
        (k.startsWith('modified') ? new Date(v!).toLocaleDateString() : v))}
    </small>
    <div className="library-actions">
      <button onClick={() => select(selection.size ? new Set() : new Set(search.results.map(r => r.path)))}>{selection.size ? uiText('取消选择') : uiText('全选')}</button>
      {uiText("已选")} {selected.length}
      <button disabled={!selected.length} onClick={() => void window.tabula.fs.writeClipboard(selected.join('\n')).then(() => files.showToast(uiText('已复制路径'), 'success'))}>{uiText("复制路径")}</button>
      <button disabled={!selected.length} onClick={() => files.copyPaths(paneId, selected)}>{uiText("复制文件")}</button>
      <ResultActions page={page} paneId={paneId} select={select} rerun={rerun}/>
      <input aria-label={uiText("批量标签")} placeholder={uiText("输入标签")} value={tag} maxLength={60} onChange={e => setTag(e.target.value)} />
      <button disabled={busy || !selected.length || !tag.trim()} onClick={() => void applyTag()}>{uiText("批量打标签")}</button>
    </div>
    <div ref={ref} className="library-result-list" onScroll={e => { page.top = e.currentTarget.scrollTop; }}>
      {rows.map(row => <div className="library-row" key={row.path} title={row.path}>
        <input className="library-result-check" type="checkbox" aria-label={uiText('选择 ') + row.path} checked={selection.has(row.path)} onChange={e => {
          const next = new Set(selection); if (e.target.checked) next.add(row.path); else next.delete(row.path); select(next);
        }}/>
        <button className="library-file" onClick={() => void files.openEntry(paneId, row)}>{row.name}<small>{row.path}</small></button>
        <button onClick={() => void files.revealInPane(paneId, row.path)}>{uiText("定位")}</button>
      </div>)}
    </div>
    {search.results.length > search.pageSize && <div className="library-actions">
      <button disabled={!offset} onClick={() => turn(-1)}>{uiText("上一页")}</button>{uiText("第")} {offset + 1} {uiText("页")}
      <button disabled={(offset + 1) * search.pageSize >= search.results.length} onClick={() => turn(1)}>{uiText("下一页")}</button>
    </div>}
  </div>;
}

function Collection({ paneId, id }: { paneId: string; id: string }) {
  const [page, setPage] = useState<SavedResults>();
  const [status, setStatus] = useState(uiText('正在读取…'));
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus(uiText('正在读取…'));
    setPage(undefined);
    async function load() {
      const rules = await window.tabula.config.get('smartCollections');
      const rule = rules?.find(r=>r.id===id);
      if (!active) return;
      if (!rule) { setStatus(uiText('集合已移除，源文件保留在原位置。')); return; }
      const result = await window.tabula.tools.run('collection', rule);
      if (!active) return;
      if (!result.ok) { setStatus(result.error.message); return; }
      const hits = result.data.items.map(item=>({...item, driveRoot: item.root ?? ''}));
      const roots = rule.kind === 'tag' ? [uiText('标签 · ') + rule.tag] : rule.roots;
      const search = { ...useFileStore.getState().globalSearch, results: hits, entries: hits,
        query: rule.name, roots, rootPath: roots[0], indexed: false, fileType: 'all' as const,
        allDepths: true, criteria: undefined, truncated: result.data.warnings.length > 0, page: 0 };
      setPage({ search, top: 0, selected: new Set() });
      setStatus(result.data.warnings.length ? uiText('跳过 ') + result.data.warnings.length + uiText(' 个不可用位置') :
        rule.kind === 'tag' ? uiText('全部标记文件') : uiText('近 ') + rule.days + uiText(' 天 · .') + rule.extension);
    }
    void load().catch(e=>{ if (active) setStatus(String(e)); });
    const refresh = () => setRevision(n=>n+1);
    window.addEventListener('tabula-collections',refresh);
    return () => {active=false; window.removeEventListener('tabula-collections',refresh);};
  },[revision,id]);
  return <div className="smart-results">
    <div className="library-bar"><strong>{status}</strong><button onClick={()=>setRevision(n=>n+1)}>{uiText("刷新集合")}</button></div>
    {page && <Results key={revision} page={page} paneId={paneId} collection/>}
  </div>;
}

function SearchSession({ paneId, descriptor }: { paneId: string; descriptor: NonNullable<Tab['resultQuery']> }) {
  const { request, queriedAt, url } = descriptor;
  const roots = request.roots?.length ? request.roots : [request.path];
  const [page, setPage] = useState(() => getResults(url));
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // While a saved query has no result set, clear any status left by the prior tab.
  useEffect(() => {
    if (!page || running) useResultStats.setState({[paneId]:{count:0,selected:0}});
  }, [page, running, paneId]);
  async function run() {
    if (running) return;
    setRunning(true);
    setStatus('');
    try {
      const unavailable: string[] = [];
      for (const path of roots) {
        const stat = await window.tabula.fs.stat(path).catch(() => null);
        if (!stat?.ok || !stat.data.isDirectory) unavailable.push(path);
      }
      if (!active.current) return;
      if (unavailable.length) { setStatus(uiText('目录离线或不可用 · ') + unavailable.join(' · ')); return; }
      const response = await window.tabula.fs.search({ ...request, refreshIndex: true });
      if (!active.current) return;
      if (!response.ok) { setStatus(response.error.message); return; }
      const { entries, elapsedMs, coverage, truncated } = response.data;
      const hits = entries.map(entry => ({ ...entry, driveRoot: entry.root ?? request.path }));
      const { minSize, maxSize, modifiedAfter, modifiedBefore } = request;
      const time = Date.now();
      setPage(replaceResults(url, { ...useFileStore.getState().globalSearch, open: false,
        rootPath: request.path, roots, query: request.query, indexed: request.indexed, request, queriedAt: time,
        fileType: request.fileType ?? 'all', criteria: { minSize, maxSize, modifiedAfter, modifiedBefore },
        allDepths: request.allDepths, entries: hits, results: hits, page: 0, elapsedMs, coverage, truncated }));
      useLayoutStore.getState().pane.updateQuery(paneId, { ...descriptor, queriedAt: time });
      if (coverage?.unreadable) setStatus(uiText('部分目录离线或无法读取 · ') + coverage.unreadable + uiText(' 项'));
    } catch (error) { setStatus(String(error)); } finally { if (active.current) setRunning(false); }
  }
  return <div className="smart-results">
    <div className="library-bar"><strong>{uiText("上次查询")} {new Date(queriedAt).toLocaleString()} · {page ? uiText('结果快照') : uiText('未重新查询')}</strong>
      <button disabled={running} onClick={() => void run()}>{running ? uiText('查询中…') : uiText('重新搜索')}</button></div>
    {status && <div className="library-bar" role="status">{status}</div>}
    {page && !running ? <Results key={queriedAt} page={page} paneId={paneId} rerun={() => void run()}/> :
      <div className="library-page library-results">
        <strong>{request.query || uiText('按条件搜索')} · {({all:uiText('全部类型'),document:uiText('文档'),code:uiText('代码'),archive:uiText('压缩包'),image:uiText('图片')})[request.fileType ?? 'all']}</strong>
        <div>{roots.join(' · ')}</div>
        <small>{request.indexed ? uiText('本地索引') : request.allDepths ? uiText('所有子目录') : uiText('深度 ') + request.maxDepth} {uiText("· 最多")} {request.maxResults} {uiText("项")}
          {request.minSize != null && uiText(' · 最小字节 ') + request.minSize}{request.maxSize != null && uiText(' · 最大字节 ') + request.maxSize}
          {request.modifiedAfter != null && uiText(' · 修改自 ') + new Date(request.modifiedAfter).toLocaleString()}
          {request.modifiedBefore != null && uiText(' · 修改至 ') + new Date(request.modifiedBefore).toLocaleString()}</small>
        <p>{uiText("仅恢复搜索条件。重新搜索后显示当前结果。")}</p>
      </div>}
  </div>;
}

export function LibraryPage({ paneId, path, query }: { paneId: string; path: string; query?: Tab['resultQuery'] }) {
  if (query?.url === path) return <SearchSession paneId={paneId} descriptor={query}/>;
  if (path.startsWith('tabula://collection/')) return <Collection paneId={paneId} id={path.slice('tabula://collection/'.length)} />;
  const page = getResults(path);
  if (path === HOME) return <Home paneId={paneId} />;
  return page ? <Results paneId={paneId} page={page}/> : <div className="library-page">{uiText("此搜索属于之前的窗口会话，请重新搜索。")}</div>;
}

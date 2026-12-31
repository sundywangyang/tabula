import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { useFileStore } from '../../stores/file-store';
import { sameFilePath } from '../../stores/file/paths';

export function SearchScope() {
  const gs = useFileStore(s => s.globalSearch);
  const [folders, setFolders] = useState<string[]>([]);
  const currentFolders = useRef<string[]>();
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    let active = true;
    void window.tabula.config.all().then(cfg => { if (active && !currentFolders.current) setFolders(currentFolders.current = cfg.searchRoots ?? []); }).catch(console.warn);
    return () => { active = false; };
  }, []);
  const scope = gs.indexed ? 'index' : gs.roots?.length ? 'projects' : 'current';
  function choose(value: string, paths = folders, refresh = false) {
    const { globalSearch: current, runGlobalSearch } = useFileStore.getState();
    if (!current.open) return;
    const indexed = value === 'index';
    const roots = value === 'current' ? undefined : paths.length ? paths : [current.rootPath];
    useFileStore.setState({ globalSearch: { ...current, roots, indexed, refreshIndex: refresh } });
    void runGlobalSearch(current.query, current.rootPath, current.fileType, current.criteria, indexed, current.limit);
  }
  function change(paths: string[]) {
    currentFolders.current = paths;
    setFolders(paths);
    void window.tabula.config.set('searchRoots', paths);
    choose(paths.length ? (gs.indexed ? 'index' : 'projects') : 'current', paths);
  }
  return <div className="project-scope">
    <div className="library-actions">
      <select aria-label={uiText("搜索范围")} value={scope} onChange={e => { choose(e.target.value); setEdit(e.target.value !== 'current'); }}>
        <option value="current">{uiText("当前目录")}</option>
        <option value="projects">{uiText("多个项目目录")}</option>
        <option value="index">{uiText("本地索引范围")}</option>
      </select>
      <button onClick={() => setEdit(!edit)}>{uiText("管理范围（")}{folders.length}）</button>
      {gs.indexed && <button onClick={() => choose('index', folders, true)}>{uiText("更新索引")}</button>}
    </div>
    {edit && <div className="project-folders">
      <small>{uiText("未添加时使用当前目录。索引仅在此窗口按需缓存名称，切换范围即释放。")}</small>
      {folders.map(path => <div key={path} title={path}><span>{path}</span><button onClick={() => change(folders.filter(x => x !== path))}>{uiText("移除")}</button></div>)}
      <button disabled={folders.length >= 32} onClick={async () => {
        const path = await window.tabula.fs.pickDirectory();
        const selected = currentFolders.current ?? [];
        if (path && selected.length < 32 && !selected.some(item => sameFilePath(path, item))) change([...selected, path]);
      }}>{uiText("＋ 添加目录")}</button>
    </div>}
  </div>;
}

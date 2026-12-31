import type { FileLockInfo } from '@tabula/bridge';
import { uiText } from '@tabula/core/locale';
import { LockKeyhole } from 'lucide-react';
import { basename } from '../stores/file/paths';
import './FileLockNotice.css';

export function FileLockNotice({ lock }: { lock: FileLockInfo }) {
  return <div className="file-lock-notice" role="status">
    <div className="file-lock-title" title={lock.path}>
      <LockKeyhole size={14} aria-hidden="true" />
      <span>{uiText`操作失败时，“${basename(lock.path)}”正被以下程序使用`}</span>
    </div>
    <ul>
      {lock.owners.map(({ name, pid }) => <li key={pid}>
        <span>{name || uiText('未知程序')}</span><code>PID {pid}</code>
      </li>)}
    </ul>
    {uiText('请先在对应程序中保存并关闭文件，再重试。')}
  </div>;
}

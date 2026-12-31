import { uiText } from '@tabula/core/locale';
import { useId, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

export interface SectionState {
  expanded: boolean;
  onToggle: () => void;
}

export function SidebarSection({ title, expanded, onToggle, action, children, className = '' }: SectionState & {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section className={`sidebar-section ${className}`} aria-label={title}>
      <div className="sidebar-header-row">
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggle}
          title={`${expanded ? uiText('折叠') : uiText('展开')}${title}`}
          aria-expanded={expanded}
          aria-controls={id}
        >
          <span className="sidebar-header">{title}</span>
          <ChevronRight className="sidebar-chevron" size={13} aria-hidden="true" />
        </button>
        {expanded && action}
      </div>
      <div id={id} hidden={!expanded}>
        {expanded && children}
      </div>
    </section>
  );
}

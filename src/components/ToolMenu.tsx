import React from 'react';
import { ChevronRight, LucideIcon } from 'lucide-react';

export interface ToolMenuItem {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  count?: number;
}

export const ToolMenu: React.FC<{
  items: ToolMenuItem[];
  onOpen: (id: string) => void;
}> = ({ items, onOpen }) => (
  <nav aria-label="Sempurnakan hasil" className="flex flex-col gap-1">
    <h3 className="text-sm font-semibold text-ink">Sempurnakan hasil</h3>
    {items.map(({ id, title, description, icon: Icon, count }) => (
      <button
        key={id}
        type="button"
        onClick={() => onOpen(id)}
        className="flex items-center gap-3 text-left p-2 rounded-lg hover:bg-surface-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
      >
        <Icon className="w-4 h-4 text-primary-text shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 text-xs font-semibold text-ink">
            {title}
            {count !== undefined && (
              <span className="px-1.5 rounded-full bg-surface-2 border border-hairline text-xs text-ink-muted tabular-nums">
                {count}
              </span>
            )}
          </span>
          <span className="block text-xs text-ink-subtle">{description}</span>
        </span>
        <ChevronRight className="w-4 h-4 text-ink-subtle shrink-0" aria-hidden="true" />
      </button>
    ))}
  </nav>
);

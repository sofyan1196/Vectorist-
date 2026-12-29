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
  layout?: 'list' | 'grid';
}> = ({ items, onOpen, layout = 'list' }) => (
  <nav aria-label="Sempurnakan hasil" className="flex flex-col gap-2">
    <h3 className="text-sm font-semibold text-ink">Sempurnakan hasil</h3>
    <div
      className={
        layout === 'grid'
          ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2'
          : 'flex flex-col gap-1'
      }
    >
      {items.map(({ id, title, description, icon: Icon, count }) => (
        <button
          key={id}
          type="button"
          onClick={() => onOpen(id)}
          className={
            layout === 'grid'
              ? 'flex items-start gap-2.5 text-left p-2.5 rounded-lg bg-surface-2/60 border border-hairline hover:bg-surface-2 hover:border-hairline-strong transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text'
              : 'flex items-center gap-3 text-left p-2 rounded-lg hover:bg-surface-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text'
          }
        >
          <Icon className="w-4 h-4 text-primary-text shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <span className="truncate">{title}</span>
              {count !== undefined && (
                <span className="px-1.5 rounded-full bg-surface-1 border border-hairline text-xs text-ink-muted tabular-nums shrink-0">
                  {count}
                </span>
              )}
            </span>
            <span className="block text-xs text-ink-subtle leading-snug mt-0.5">{description}</span>
          </span>
          {layout === 'list' && (
            <ChevronRight className="w-4 h-4 text-ink-subtle shrink-0" aria-hidden="true" />
          )}
        </button>
      ))}
    </div>
  </nav>
);

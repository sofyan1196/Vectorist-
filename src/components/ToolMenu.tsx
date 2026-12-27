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
    <h3 className="text-sm font-semibold text-slate-900">Sempurnakan hasil</h3>
    {items.map(({ id, title, description, icon: Icon, count }) => (
      <button
        key={id}
        type="button"
        onClick={() => onOpen(id)}
        className="flex items-center gap-3 text-left p-2 rounded-lg hover:bg-slate-50 cursor-pointer"
      >
        <Icon className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            {title}
            {count !== undefined && (
              <span className="px-1.5 rounded-full bg-slate-100 text-[10px] text-slate-600 tabular-nums">
                {count}
              </span>
            )}
          </span>
          <span className="block text-[11px] text-slate-500">{description}</span>
        </span>
        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
      </button>
    ))}
  </nav>
);

import { ChevronDown } from 'lucide-react';

export default function ApplySectionTitle({ icon: Icon, title, description }) {
  return <summary>
    <span className="grid size-8 shrink-0 place-items-center rounded-md bg-zinc-800 text-zinc-200">
      <Icon size={16} aria-hidden="true" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block font-medium">{title}</span>
      {description && <span className="smart-muted block truncate" title={description}>{description}</span>}
    </span>
    <ChevronDown size={15} aria-hidden="true" className="smart-chevron shrink-0" />
  </summary>;
}

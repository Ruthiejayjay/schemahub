import type { SchemaChangeRecord } from '@schemahub/schema-engine';
import { cn } from '../lib/cn';
import { StatusTag, criticalityToVariant } from './StatusTag';

export type AstChangeItem = Pick<
  SchemaChangeRecord,
  'criticality' | 'code' | 'path' | 'message'
>;

export interface AstChangeRowProps {
  change: AstChangeItem;
  onSelect?: () => void;
  active?: boolean;
  className?: string;
}

export function AstChangeRow({
  change,
  onSelect,
  active = false,
  className,
}: AstChangeRowProps) {
  const Tag = onSelect ? 'button' : 'div';

  return (
    <Tag
      type={onSelect ? 'button' : undefined}
      onClick={onSelect}
      className={cn(
        'w-full text-left border-b border-border-subtle px-3 py-2.5 last:border-b-0 transition-colors',
        onSelect && 'cursor-pointer hover:bg-subtle/70',
        active && 'bg-subtle',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusTag variant={criticalityToVariant(change.criticality)}>
          {change.criticality}
        </StatusTag>
        <span className="font-mono text-xs font-medium text-foreground break-all">
          {change.path}
        </span>
        <span className="ml-auto font-mono text-[10px] text-muted">
          {change.code}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-secondary">
        {change.message}
      </p>
    </Tag>
  );
}
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";

export function Panel({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("rounded-[6px] border border-border bg-card", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface PanelHeaderProps extends HTMLAttributes<HTMLDivElement> {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  muted?: boolean;
}

export function PanelHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  muted = false,
  className,
  children,
  ...props
}: PanelHeaderProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 border-b border-border px-4 py-3",
        muted ? "bg-sidebar" : "bg-card",
        "rounded-t-[5px]",
        className,
      )}
      {...props}
    >
      <div className="min-w-0">
        {eyebrow && (
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
            {eyebrow}
          </div>
        )}
        {title && (
          <h2 className="truncate text-[14px] font-semibold text-foreground">
            {title}
          </h2>
        )}
        {subtitle && (
          <p className="mt-0.5 text-xs text-secondary">{subtitle}</p>
        )}
        {children}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function PanelBody({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("p-4", className)} {...props}>
      {children}
    </div>
  );
}

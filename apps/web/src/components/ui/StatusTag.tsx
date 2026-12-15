import type { ChangeCriticality } from "@schemahub/schema-engine";
import type { HTMLAttributes } from "react";
import { cn } from "../lib/cn";

export type StatusTagVariant =
  | "breaking"
  | "dangerous"
  | "safe"
  | "brand"
  | "neutral";

export interface StatusTagProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: StatusTagVariant;
  dot?: boolean;
}

const VARIANT_CLASSES: Record<StatusTagVariant, string> = {
  breaking: "bg-breaking-bg text-breaking border-breaking/25",
  dangerous: "bg-dangerous-bg text-dangerous border-dangerous/25",
  safe: "bg-safe-bg text-safe border-safe/25",
  brand: "bg-brand-soft text-brand border-brand/25",
  neutral: "bg-subtle text-secondary border-border",
};

const DOT_CLASSES: Record<StatusTagVariant, string> = {
  breaking: "bg-breaking",
  dangerous: "bg-dangerous",
  safe: "bg-safe",
  brand: "bg-brand",
  neutral: "bg-muted",
};

export function criticalityToVariant(
  criticality: ChangeCriticality,
): StatusTagVariant {
  switch (criticality) {
    case "BREAKING":
      return "breaking";
    case "DANGEROUS":
      return "dangerous";
    case "SAFE":
      return "safe";
  }
}

export function StatusTag({
  variant = 'neutral',
  dot = false,
  className,
  children,
  ...props
}: StatusTagProps) {
    return (
        <span
        className={cn(
        'inline-flex items-center gap-1.5 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider leading-none',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
        >
            {children}
        </span>
    );
}

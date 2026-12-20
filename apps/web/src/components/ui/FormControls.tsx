"use client";

import type {
  InputHTMLAttributes,
  LabelHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "../lib/cn";

export function FieldLabel({
  className,
  children,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "block font-mono text-[10px] font-semibold uppercase tracking-wider text-muted mb-1.5",
        className,
      )}
      {...props}
    >
      {children}
    </label>
  );
}

export function FieldError({ message }: { message?: string | null }) {
  if (!message) return null;
  return <p className="mt-1 text-xs text-breaking">{message}</p>;
}

const BASE_CONTROL_CLASSES =
  "w-full rounded-[4px] border border-border bg-card px-2.5 py-1.5 text-[13px] text-foreground placeholder:text-muted transition-colors focus:border-brand focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed";

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input className={cn(BASE_CONTROL_CLASSES, "h-8", className)} {...props} />
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        BASE_CONTROL_CLASSES,
        "min-h-[84px] py-2 leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(BASE_CONTROL_CLASSES, "h-8 cursor-pointer", className)}
      {...props}
    >
      {children}
    </select>
  );
}

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  description?: string;
}

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
  description,
}: ToggleProps) {
  return (
    <div className="flex items-start justify-between gap-4">
      {(label || description) && (
        <div className="min-w-0">
          {label && (
            <div className="text-[13px] font-medium text-foreground">
              {label}
            </div>
          )}
          {description && (
            <p className="mt-0.5 text-xs text-secondary">{description}</p>
          )}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-[3px] border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
          checked ? "border-brand bg-brand" : "border-border bg-subtle",
        )}
      >
        <span
          className={cn(
            "inline-block h-3.5 w-3.5 rounded-[2px] bg-card transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-[2px]",
          )}
        />
      </button>
    </div>
  );
}

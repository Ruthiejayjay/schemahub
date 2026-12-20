"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "./ThemeProvider";

interface ThemeToggleProps {
  showLabel?: boolean;
  className?: string;
}

export function ThemeToggle({
  showLabel = false,
  className = "",
}: ThemeToggleProps) {
  const { theme, mounted, toggleTheme } = useTheme();
  const isDark = mounted && theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={[
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-[4px] border border-border bg-card px-2 text-xs font-medium text-secondary transition-colors hover:bg-subtle hover:text-foreground cursor-pointer",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Moon className="h-3.5 w-3.5" aria-hidden="true" />
        )
      ) : (
        <span className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {showLabel && (
        <span className="font-mono text-[11px]">
          {isDark ? "Light" : "Dark"}
        </span>
      )}
    </button>
  );
}

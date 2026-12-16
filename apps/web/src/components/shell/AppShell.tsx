"use client";

import {
  BookOpen,
  ChevronDown,
  Code2,
  GitPullRequest,
  History,
  LayoutGrid,
  LogOut,
  Plus,
  Settings,
  Users,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { cn } from "@/components/lib/cn";
import { getInitials, shortHash } from "@/components/lib/format";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { StatusTag } from "@/components/ui";

export interface ActiveProjectMeta {
  slug: string;
  name: string;
  schemaFormat?: string;
  latestVersionNumber?: number;
  sdlHash?: string | null;
  requireApprovalForBreaking?: boolean;
}

interface AppShellProps {
  orgSlug: string;
  orgName?: string;
  project?: ActiveProjectMeta;
  children: ReactNode;
}

export function AppShell({
  orgSlug,
  orgName,
  project,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, organizations, wsStatus, logout } = useAuth();
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const projectBase = project
    ? `/orgs/${orgSlug}/projects/${project.slug}`
    : null;

  const orgNav = [
    {
      label: "Overview",
      href: `/orgs/${orgSlug}`,
      icon: LayoutGrid,
      exact: true,
    },
    {
      label: "Team & Audit Log",
      href: `/orgs/${orgSlug}/members`,
      icon: Users,
      exact: false,
    },
  ];

  const projectNav = projectBase
    ? [
        { label: "Schema Editor", href: `${projectBase}/editor`, icon: Code2 },
        {
          label: "Proposals",
          href: `${projectBase}/proposals`,
          icon: GitPullRequest,
        },
        {
          label: "Versions & Diff",
          href: `${projectBase}/versions`,
          icon: History,
        },
        {
          label: "Docs Explorer",
          href: `${projectBase}/docs`,
          icon: BookOpen,
        },
        { label: "Webhooks", href: `${projectBase}/webhooks`, icon: Webhook },
        {
          label: "Policy & CI Keys",
          href: `${projectBase}/settings`,
          icon: Settings,
        },
      ]
    : [];

  const wsBadge =
    wsStatus === "connected"
      ? { variant: "safe" as const, label: "connected" }
      : wsStatus === "connecting"
        ? { variant: "dangerous" as const, label: "connecting" }
        : { variant: "neutral" as const, label: "standby" };

  async function handleLogout() {
    setUserMenuOpen(false);
    await logout();
    router.replace("/login");
  }

  return (
    <div className="min-h-screen bg-canvas text-foreground flex flex-col">
      {/* Topbar: 56px */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-4">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href={`/orgs/${orgSlug}`}
            className="flex items-center gap-2 shrink-0"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-brand font-mono text-[11px] font-bold text-white">
              SH
            </span>
            <span className="text-[14px] font-semibold tracking-tight">
              SchemaHub
            </span>
          </Link>

          <span className="font-mono text-muted">/</span>

          {/* Organization Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setOrgMenuOpen((o) => !o);
                setUserMenuOpen(false);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2 font-mono text-xs text-foreground hover:bg-subtle cursor-pointer"
            >
              <span className="truncate max-w-[160px]">
                {orgName ?? orgSlug}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-muted" />
            </button>

            {orgMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-60 rounded-[6px] border border-border bg-card py-1 z-40">
                <div className="px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted border-b border-border-subtle">
                  Organizations
                </div>
                {organizations.map((org) => (
                  <Link
                    key={org.id}
                    href={`/orgs/${org.slug}`}
                    onClick={() => setOrgMenuOpen(false)}
                    className={cn(
                      "flex items-center justify-between px-3 py-2 text-xs hover:bg-subtle",
                      org.slug === orgSlug
                        ? "text-brand font-medium"
                        : "text-foreground",
                    )}
                  >
                    <span className="truncate">{org.name}</span>
                    <span className="font-mono text-[10px] text-muted">
                      {org.myRole ?? "MEMBER"}
                    </span>
                  </Link>
                ))}
                <div className="border-t border-border-subtle mt-1 pt-1">
                  <Link
                    href="/onboarding"
                    onClick={() => setOrgMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-xs text-secondary hover:bg-subtle hover:text-foreground"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Organization
                  </Link>
                </div>
              </div>
            )}
          </div>

          {project && (
            <>
              <span className="font-mono text-muted">/</span>
              <Link
                href={`${projectBase}/editor`}
                className="truncate font-mono text-xs font-medium text-foreground hover:text-brand"
              >
                {project.slug}
              </Link>
              {project.latestVersionNumber ? (
                <StatusTag variant="safe" dot>
                  v{project.latestVersionNumber} live
                </StatusTag>
              ) : (
                <StatusTag variant="neutral">unpublished</StatusTag>
              )}
            </>
          )}
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-2">
          <ThemeToggle />

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((o) => !o);
                setOrgMenuOpen(false);
              }}
              aria-label="Account menu"
              className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-border bg-subtle font-mono text-xs font-semibold text-foreground hover:border-brand cursor-pointer"
            >
              {getInitials(user?.name)}
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-56 rounded-[6px] border border-border bg-card py-1 z-40">
                <div className="border-b border-border-subtle px-3 py-2">
                  <div className="truncate text-xs font-semibold text-foreground">
                    {user?.name}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted">
                    {user?.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2 px-3 py-2 text-xs text-breaking hover:bg-subtle cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Body: 240px Sidebar + Content */}
      <div className="flex flex-1 min-h-0">
        <aside className="hidden md:flex w-60 shrink-0 flex-col justify-between border-r border-border bg-sidebar">
          <div className="p-3 space-y-5">
            <div>
              <div className="px-2.5 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                Organization
              </div>
              <nav className="space-y-0.5">
                {orgNav.map((item) => {
                  const active = item.exact
                    ? pathname === item.href
                    : pathname.startsWith(item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "flex items-center gap-2.5 px-2.5 py-2 text-[13px] transition-colors border-l-2",
                        active
                          ? "border-brand bg-card font-medium text-foreground"
                          : "border-transparent text-secondary hover:bg-subtle hover:text-foreground",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          active ? "text-brand" : "text-muted",
                        )}
                      />
                      {item.label}
                    </Link>
                  );
                })}
              </nav>
            </div>

            {projectNav.length > 0 && (
              <div>
                <div className="px-2.5 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                  Graph Workspace
                </div>
                <nav className="space-y-0.5">
                  {projectNav.map((item) => {
                    const active = pathname.startsWith(item.href);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={cn(
                          "flex items-center gap-2.5 px-2.5 py-2 text-[13px] transition-colors border-l-2",
                          active
                            ? "border-brand bg-card font-medium text-foreground"
                            : "border-transparent text-secondary hover:bg-subtle hover:text-foreground",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            active ? "text-brand" : "text-muted",
                          )}
                        />
                        {item.label}
                      </Link>
                    );
                  })}
                </nav>
              </div>
            )}
          </div>

          {/* Governance & Runtime Status Footer */}
          <div className="border-t border-border p-3 space-y-2.5">
            <div className="rounded-[4px] border border-border bg-card p-2.5 space-y-1.5">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                Governance Policy
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-secondary">Breaking gate</span>
                <span className="font-mono text-foreground">
                  {project?.requireApprovalForBreaking === false
                    ? "Open"
                    : "Admin only"}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-secondary">Realtime WS</span>
                <StatusTag variant={wsBadge.variant} dot>
                  {wsBadge.label}
                </StatusTag>
              </div>
            </div>

            <div className="flex items-center justify-between px-1 font-mono text-[10px] text-muted">
              <span>Format: {project?.schemaFormat ?? "GRAPHQL_SDL"}</span>
              <span>{shortHash(project?.sdlHash)}</span>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}

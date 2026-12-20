"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Skeleton } from "@/components/ui";

export default function HomePage() {
  const router = useRouter();
  const { status, organizations } = useAuth();

  useEffect(() => {
    if (status === "loading") return;

    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }

    if (organizations.length > 0) {
      router.replace(`/orgs/${organizations[0].slug}`);
    } else {
      router.replace("/onboarding");
    }
  }, [organizations, router, status]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-8">
      <div className="w-full max-w-xs space-y-3">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-brand font-mono text-[11px] font-bold text-white">
            SH
          </div>
          <span className="font-mono text-xs text-muted">
            Restoring session...
          </span>
        </div>
        <Skeleton className="h-2 w-full" />
      </div>
    </main>
  );
}

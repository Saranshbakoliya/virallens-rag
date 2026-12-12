"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getCurrentUser } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then(() => {
        if (active) router.replace("/workspace");
      })
      .catch(() => {
        if (active) router.replace("/login");
      });
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50">
      <p className="text-sm text-slate-500">Checking session...</p>
    </main>
  );
}

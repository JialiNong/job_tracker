"use client";

/**
 * Vercel Web Analytics for the public demo (rendered by layout.tsx there only).
 * Skips browsers opted out with ?notrack=1.
 */
import { useEffect } from "react";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { applyOptOutParam, isOptedOut } from "@/lib/analytics-opt-out";

function skipOptedOut(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    return isOptedOut(localStorage) ? null : event;
  } catch {
    return event; // localStorage blocked: count the visit
  }
}

export function DemoAnalytics() {
  // Runs before the analytics script has loaded, so the ?notrack=1 visit itself is skipped too
  useEffect(() => {
    try {
      applyOptOutParam(window.location.search, localStorage);
    } catch { /* localStorage blocked: nothing to save */ }
  }, []);
  return <Analytics beforeSend={skipOptedOut} />;
}

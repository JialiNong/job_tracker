"use client";
import { useEffect } from "react";

/**
 * Sets <html data-hydrated="1"> once this page's client app has hydrated.
 * Before that, a change to a controlled select is lost (React resets it), so
 * browser tests wait for the marker before they interact.
 */
export function useHydratedMarker() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "1";
  }, []);
}

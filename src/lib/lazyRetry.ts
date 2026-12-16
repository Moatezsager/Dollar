import { lazy, type ComponentType } from "react";

// After a deploy, a visitor's cached shell can request a chunk from the
// previous build (or vice versa), which fails or lacks the named export and
// crashes the page. Reload once to fetch a consistent build instead.
export function lazyRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      const module = await factory();
      if (!module || typeof module.default === "undefined") {
        throw new Error("lazy chunk missing export");
      }
      return module;
    } catch (error) {
      const key = "lazy-chunk-reloaded";
      try {
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, "1");
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      } catch { /* storage unavailable: surface the original error */ }
      throw error;
    }
  });
}

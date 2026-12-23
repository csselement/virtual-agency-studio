import { useSyncExternalStore } from "react";
import { postJson } from "./App";
import { refresh } from "./board";

// Start checks only from an explicit action. A remount or history change must never bill another check.
const checks = new Map<string, { pending: boolean; error?: string }>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}
export function useShotCheck(id?: string | null) {
  return useSyncExternalStore(subscribe, () => (id ? checks.get(id) : undefined));
}
export async function checkShot(id: string) {
  if (checks.get(id)?.pending) return;
  checks.set(id, { pending: true });
  notify();
  try {
    await postJson("/api/assets/" + id + "/analyze", {});
    checks.delete(id);
  } catch (error) {
    checks.set(id, {
      pending: false,
      error: error instanceof Error ? error.message : "Could not check the shot.",
    });
  } finally {
    notify();
    refresh();
  }
}

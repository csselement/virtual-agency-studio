import { useEffect, useRef, useState } from "react";
import { type CaptureModel, type BookingProgress } from "@virtual-agency/shared";
import { apiBaseUrl, postJson } from "./App";
import { refresh } from "./board";

const route = (id: string) => "/api/prompt-recipes/" + id + "/shoot";
const pendingKey = (id: string) => "agency:shoot:" + id;
function token() {
  // The Pi is usually reached over LAN HTTP where randomUUID isn't available.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function useBookingShoot(recipeId: string | undefined, navigate: (path: string) => void) {
  const [pending, setPending] = useState<BookingProgress>();
  const [problem, setProblem] = useState("");
  const jump = useRef(navigate);
  jump.current = navigate;
  const [tracking, setTracking] = useState<{ id: string; key: string }>();
  const start = async (id: string, characterId: string, model: CaptureModel, retry: boolean) => {
    const requestId = token();
    sessionStorage.setItem(pendingKey(id), requestId);
    let shoot: BookingProgress;
    try {
      shoot = await postJson<BookingProgress>(route(id), { requestId, characterId, model, retry });
    } catch (error) {
      // A lost POST response can still mean the studio accepted a paid job.
      // Recover by request ID before enabling another take. Never resubmit on a timeout.
      setProblem("Checking booking status…");
      setTracking({ id, key: requestId });
      throw error;
    }
    sessionStorage.setItem(pendingKey(id), shoot.requestId);
    setProblem("");
    setPending(shoot);
    setTracking({ id, key: shoot.requestId });
  };
  useEffect(() => {
    if (!recipeId) {
      setPending(undefined);
      setProblem("");
      return;
    }
    let alive = true,
      timer = 0;
    let key = tracking?.id === recipeId ? tracking.key : sessionStorage.getItem(pendingKey(recipeId));
    const poll = async () => {
      try {
        const r = await fetch(
          apiBaseUrl() + route(recipeId) + (key ? "?requestId=" + encodeURIComponent(key) : ""),
          { cache: "no-store" },
        );
        if (!r.ok) throw Error("Status unavailable");
        const { shoot } = (await r.json()) as { shoot?: BookingProgress };
        if (!alive) return;
        setProblem("");
        if (!shoot) {
          sessionStorage.removeItem(pendingKey(recipeId));
          setPending(undefined);
          return;
        }
        setPending(shoot);
        if (shoot.status === "complete" || shoot.status === "failed") {
          sessionStorage.removeItem(pendingKey(recipeId));
          refresh();
          if (shoot.status === "complete" && shoot.assetId)
            jump.current("/review?item=portfolio:" + shoot.assetId);
          return;
        }
        key = shoot.requestId;
        sessionStorage.setItem(pendingKey(recipeId), key);
      } catch {
        if (!alive || !key) return;
        setProblem("Reconnecting to the studio…");
      }
      timer = window.setTimeout(poll, 2800);
    };
    void poll();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [recipeId, tracking]);
  const shoot = pending?.recipeId === recipeId ? pending : undefined;
  const inFlight = shoot?.status === "generating" || shoot?.status === "checking";
  return { start, shoot, inFlight, problem };
}

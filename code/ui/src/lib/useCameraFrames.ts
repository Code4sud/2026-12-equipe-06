import { useCallback, useEffect, useState } from "react";

/** Loads one frame aside; resolves to its URL once the image really decoded, or null on failure. */
function loadFrame(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const url = `${src}${src.includes("?") ? "&" : "?"}t=${Date.now()}`;
    const img = new Image();
    img.onload = () => resolve(url);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Which camera feeds really deliver images: a camera counts as available only once one frame loaded,
 * never because its tile exists (a "Connexion…" or "Flux indisponible" placeholder is not a camera).
 *
 * Feeds that have no frame yet are probed in the background (sequentially, one round at a time), so a
 * camera coming back appears without a page refresh. Once a feed is on screen, its own tile keeps it
 * refreshed and calls `lost(src)` if it stops answering: the feed then goes back to being probed.
 *
 * Returns, per source URL, the first frame loaded (the tile starts from it, no loading placeholder).
 */
export function useCameraFrames(srcs: string[], online: boolean, intervalMs = 2500) {
  const [frames, setFrames] = useState<Record<string, string>>({});

  // going offline forgets every frame: on reconnection each feed must prove itself again
  const [wasOnline, setWasOnline] = useState(online);
  if (online !== wasOnline) {
    setWasOnline(online);
    if (!online) setFrames({});
  }

  const pending = srcs.filter((src) => !frames[src]).join("\n");

  useEffect(() => {
    if (!online || !pending) return;
    let alive = true;
    let timer: number | undefined;
    const todo = pending.split("\n");

    const round = async () => {
      const found = (await Promise.all(todo.map(async (src) => [src, await loadFrame(src)] as const))).filter(
        (entry): entry is readonly [string, string] => entry[1] !== null,
      );
      if (!alive) return;
      if (found.length) setFrames((prev) => ({ ...prev, ...Object.fromEntries(found) }));
      // the next round only after this one ended: no probe ever stacks up
      timer = window.setTimeout(round, intervalMs);
    };

    round();
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [online, pending, intervalMs]);

  const lost = useCallback((src: string) => {
    setFrames((prev) => {
      if (!(src in prev)) return prev;
      const next = { ...prev };
      delete next[src];
      return next;
    });
  }, []);

  return { frames: online ? frames : {}, lost };
}

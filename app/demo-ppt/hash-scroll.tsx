"use client";

import { useLayoutEffect } from "react";

export function HashScroll() {
  useLayoutEffect(() => {
    function alignTarget(id: string) {
      if (!id) {
        return;
      }

      const target = document.getElementById(id);
      const stage = document.querySelector<HTMLElement>(".deck-stage");

      if (target && stage) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, left: 0 });
          stage.scrollTo({
            top: target.offsetTop - stage.offsetTop,
            behavior: "auto"
          });
        });
      }
    }

    function alignHashTarget() {
      alignTarget(window.location.hash.slice(1));
    }

    function handleHashLinkClick(event: MouseEvent) {
      if (!(event.target instanceof Element)) {
        return;
      }

      const link = event.target.closest<HTMLAnchorElement>('a[href^="#slide-"]');

      if (!link) {
        return;
      }

      const id = link.hash.slice(1);

      if (!id || !document.getElementById(id)) {
        return;
      }

      event.preventDefault();
      window.history.pushState(null, "", link.hash);
      alignTarget(id);
    }

    alignHashTarget();
    document.addEventListener("click", handleHashLinkClick);
    window.addEventListener("hashchange", alignHashTarget);
    return () => {
      document.removeEventListener("click", handleHashLinkClick);
      window.removeEventListener("hashchange", alignHashTarget);
    };
  }, []);

  return null;
}

// Shared behaviour for the small floating launcher tabs (YouTube "Curate feed"
// and the chat "YFC relay"): docked to a screen edge, draggable, position remembered.
// CSS (per page) uses the classes yfc-dock-left / yfc-dock-right / yfc-dragging.
(() => {
  "use strict";

  const DRAG_THRESHOLD_PX = 5;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /**
   * @param {HTMLElement} button
   * @param {{key:string, defaultTop?:number, defaultSide?:"left"|"right", onChange?:(pos:{side:string, top:number})=>void}} options
   *   top is a 0..1 fraction of the viewport height (centre of the tab).
   */
  function attach(button, { key, defaultTop = 0.4, defaultSide = "right", onChange } = {}) {
    let pos = { side: defaultSide, top: defaultTop };
    let drag = null;
    let suppressClick = false;

    function apply() {
      const height = button.offsetHeight || 32;
      const top = clamp(pos.top * window.innerHeight - height / 2, 8, Math.max(8, window.innerHeight - height - 8));
      button.style.top = `${top}px`;
      button.style.left = "";
      button.style.right = "";
      button.classList.toggle("yfc-dock-left", pos.side === "left");
      button.classList.toggle("yfc-dock-right", pos.side !== "left");
    }

    const save = () => { try { chrome.storage.local.set({ [key]: pos }); } catch (_) {} };

    // A drag must not also count as a click on the button.
    button.addEventListener("click", (event) => {
      if (!suppressClick) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      suppressClick = false;
    }, true);

    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const rect = button.getBoundingClientRect();
      drag = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, moved: false
      };
    });

    button.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        button.classList.add("yfc-dragging");
        try { button.setPointerCapture(event.pointerId); } catch (_) {}
      }
      const x = clamp(event.clientX - drag.offsetX, 0, Math.max(0, window.innerWidth - button.offsetWidth));
      const y = clamp(event.clientY - drag.offsetY, 0, Math.max(0, window.innerHeight - button.offsetHeight));
      button.style.left = `${x}px`;
      button.style.right = "auto";
      button.style.top = `${y}px`;
    });

    const finish = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const wasDrag = drag.moved;
      drag = null;
      if (!wasDrag) return;
      button.classList.remove("yfc-dragging");
      try { button.releasePointerCapture(event.pointerId); } catch (_) {}
      const rect = button.getBoundingClientRect();
      pos = {
        side: rect.left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right",
        top: clamp((rect.top + rect.height / 2) / window.innerHeight, 0.04, 0.96)
      };
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 80);
      apply();
      save();
      onChange?.({ ...pos });
    };
    button.addEventListener("pointerup", finish);
    button.addEventListener("pointercancel", finish);

    const onResize = () => {
      if (!button.isConnected) { window.removeEventListener("resize", onResize); return; }
      apply();
    };
    window.addEventListener("resize", onResize);

    apply();
    try {
      chrome.storage.local.get([key]).then((saved) => {
        const stored = saved?.[key];
        if (stored && (stored.side === "left" || stored.side === "right") && Number.isFinite(stored.top)) {
          pos = { side: stored.side, top: clamp(stored.top, 0.04, 0.96) };
          apply();
          onChange?.({ ...pos });
        }
      }, () => {});
    } catch (_) {}

    return { side: () => pos.side, top: () => pos.top, apply };
  }

  globalThis.YFC_PILL = Object.freeze({ attach });
})();

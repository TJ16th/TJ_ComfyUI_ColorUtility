// Shared overlay tracker for TJ_ComfyUI_ColorUtility
//
// The picker / palette UIs are `position: fixed` DOM elements that float below
// their node. They used to be positioned from node.onDrawForeground, but
// LiteGraph stops calling that as soon as the node is culled (panned off
// screen), collapsed, or belongs to a graph that is not being displayed. The
// overlay then froze at its last position - typically stuck against the edge of
// the screen.
//
// This module positions overlays from its own requestAnimationFrame loop, so it
// keeps working when the node itself is not drawn, and it hides or clips the
// overlay whenever it should not be visible.
import { app } from "/scripts/app.js";

const tracked = new Map(); // node -> entry
let rafId = null;

function setStyle(entry, prop, value) {
    // Skip redundant writes so an idle canvas costs (almost) nothing per frame
    if (entry.applied[prop] === value) return;
    entry.applied[prop] = value;
    entry.element.style[prop] = value;
}

function hide(entry) {
    setStyle(entry, "visibility", "hidden");
}

function mount(entry) {
    const parent = app.canvas?.canvas?.parentElement || document.body;
    parent.appendChild(entry.element);
}

function updateEntry(node, entry, lgCanvas, rect) {
    if (!node.graph) {
        // Removed from its graph without onRemoved reaching us
        untrackOverlay(node);
        return;
    }
    if (!entry.element.isConnected) mount(entry);

    const ds = lgCanvas?.ds;
    const displayedGraph = lgCanvas?.graph ?? app.graph;
    if (!ds || !rect || node.graph !== displayedGraph || node.flags?.collapsed) {
        hide(entry);
        return;
    }

    const scale = ds.scale || 1;
    const [offX, offY] = ds.offset || [0, 0];

    // Same formula as before: (nodePos + ds.offset) * ds.scale + canvasRect.{left,top}
    const x = (node.pos[0] + offX) * scale + rect.left;
    const y = (node.pos[1] + offY) * scale + rect.top + node.size[1] * scale + entry.gap;

    if (!entry.width || !entry.height) {
        entry.width = entry.element.offsetWidth;
        entry.height = entry.element.offsetHeight;
    }
    const right = x + entry.width * scale;
    const bottom = y + entry.height * scale;

    // Entirely outside the graph canvas -> not visible at all
    if (right <= rect.left || x >= rect.right || bottom <= rect.top || y >= rect.bottom) {
        hide(entry);
        return;
    }

    // Partially outside -> clip to the canvas so the overlay never spills over
    // the surrounding UI. clip-path is in the element's own (unscaled) pixels.
    const clipTop = Math.max(0, (rect.top - y) / scale);
    const clipLeft = Math.max(0, (rect.left - x) / scale);
    const clipRight = Math.max(0, (right - rect.right) / scale);
    const clipBottom = Math.max(0, (bottom - rect.bottom) / scale);
    const clipped = clipTop || clipLeft || clipRight || clipBottom;

    setStyle(entry, "left", `${x}px`);
    setStyle(entry, "top", `${y}px`);
    setStyle(entry, "transform", `scale(${scale})`);
    setStyle(entry, "clipPath", clipped
        ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)`
        : "none");
    setStyle(entry, "visibility", "visible");
}

function updateAll() {
    const lgCanvas = app.canvas;
    const rect = lgCanvas?.canvas?.getBoundingClientRect();
    for (const [node, entry] of tracked) {
        try {
            updateEntry(node, entry, lgCanvas, rect);
        } catch (e) {
            console.error("[Comfy.TJnodes.OverlayTracker] update failed", e);
            hide(entry);
        }
    }
}

function tick() {
    rafId = null;
    if (!tracked.size) return;
    updateAll();
    rafId = requestAnimationFrame(tick);
}

/**
 * Keep `element` positioned below `node` for as long as the node lives in a graph.
 * Safe to call repeatedly; only the first call for a node has any effect.
 */
export function trackOverlay(node, element, { gap = 0 } = {}) {
    if (tracked.has(node)) return;
    const entry = { element, gap, width: 0, height: 0, applied: {} };
    // Stay hidden until the first update has positioned the element
    hide(entry);
    mount(entry);
    tracked.set(node, entry);
    if (rafId === null) rafId = requestAnimationFrame(tick);
}

/** Stop tracking `node` and take its overlay out of the document. */
export function untrackOverlay(node) {
    const entry = tracked.get(node);
    if (!entry) return;
    tracked.delete(node);
    try { entry.element.remove(); } catch {}
}

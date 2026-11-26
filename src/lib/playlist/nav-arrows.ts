/**
 * Previous / next arrows over a playlist entry: the top frame of the entry's tab (content
 * script) and the card page. DOM only.
 *
 * Two tabs at the middle of the left and right edges, in the top layer above the page,
 * a maximized video and our overlay. They wake (dimly) for a few seconds whenever the
 * pointer moves, and show fully under it. Asleep they're invisible but still there, so
 * pointing at the edge shows one before it can be clicked. Pointer moves over our overlay
 * iframe reach us through its `pointer` / `activity` events (`poke`); ones over a
 * site's own iframes (an embedded player) don't, but the edges still answer to hovering.
 *
 * Previous only from the second entry on; Next on the last entry finishes the playlist
 * (or starts the next lap), like the popup's.
 *
 * A 🗑 in the top-right corner prunes the entry (skipped in every playlist from now on:
 * prune.ts) and moves on; on a pruned entry (the Pruned playlist, say) it's shown pressed,
 * and brings it back. Unlike the arrows it can't be clicked while asleep: it would sit
 * invisibly over the corner of the site's own header.
 *
 * Toasts: a confirmation at the top middle for a few seconds ("Pruned …", "Restored …",
 * "Added to …"), whether or not the pointer moved; never in the way of a click.
 */
import type { Toast } from './messages';
import { WTV_UI_ATTR } from '../ads/probe';
import { onRestacked } from '../overlay/top-layer';

export type NavStep = 'previous' | 'next' | 'prune' | 'unprune';

export interface NavArrows {
  /** Show Previous (not on the first entry). */
  update(canPrevious: boolean): void;
  /** The entry is pruned (the 🗑 pressed); null: no 🗑. */
  setPruned(pruned: boolean | null): void;
  /** Say something for a few seconds (replacing what was said). */
  toast(toast: Toast): void;
  /** The pointer moved (somewhere we can't see ourselves). */
  poke(): void;
  /** Out of the way (the selector picker is running). */
  suspend(on: boolean): void;
  remove(): void;
}

const AWAKE_MS = 2500;
const TOAST_MS = 3200;
const TOAST_ICONS: Record<Toast['tone'], string> = {
  prune: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  restore: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  assign: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const ARROW = (d: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const TRASH =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STYLE = `
  button {
    all: initial;
    position: fixed;
    top: 50%;
    translate: 0 -50%;
    width: 44px;
    height: 104px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    cursor: pointer;
    pointer-events: auto;
    color: #fff;
    background: rgb(0 0 0 / 0.35);
    opacity: 0;
    transition: opacity 0.25s, background-color 0.15s;
  }
  button[hidden], :host([data-suspended]) button { display: none; }
  .prev { left: 0; border-radius: 0 14px 14px 0; }
  .next { right: 0; border-radius: 14px 0 0 14px; }
  .awake button { opacity: 0.55; }
  button:hover, button:focus-visible { opacity: 1; background: rgb(0 0 0 / 0.6); }
  svg { width: 26px; height: 26px; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.6)); }
  .prune {
    top: 16px;
    right: 16px;
    translate: none;
    width: 48px;
    height: 48px;
    border-radius: 12px;
    pointer-events: none;
  }
  .awake .prune, .prune:focus-visible { pointer-events: auto; }
  .prune svg { width: 24px; height: 24px; }
  .prune[aria-pressed='true'] { background: rgb(196 49 75 / 0.85); }
  .prune[aria-pressed='true']:hover, .prune[aria-pressed='true']:focus-visible { background: rgb(196 49 75 / 1); }
  .toast {
    position: fixed;
    top: 24px;
    left: 50%;
    translate: -50% -12px;
    max-width: min(560px, calc(100vw - 160px));
    display: flex;
    align-items: center;
    gap: 14px;
    box-sizing: border-box;
    padding: 14px 22px 14px 16px;
    border-radius: 16px;
    background: rgb(20 20 24 / 0.86);
    box-shadow: 0 8px 28px rgb(0 0 0 / 0.45);
    color: #fff;
    font: 500 17px/1.3 system-ui, -apple-system, 'Segoe UI', sans-serif;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s, translate 0.2s;
  }
  .toast.show { opacity: 1; translate: -50% 0; }
  :host([data-suspended]) .toast { display: none; }
  .toast .icon {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .toast .icon svg { width: 22px; height: 22px; filter: none; }
  .toast[data-tone='prune'] .icon { background: rgb(196 49 75); }
  .toast[data-tone='restore'] .icon { background: rgb(91 61 245); }
  .toast[data-tone='assign'] .icon { background: rgb(30 150 90); }
  .toast .text { min-width: 0; }
  .toast .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toast .detail { margin-top: 2px; font-size: 13.5px; font-weight: 400; color: rgb(255 255 255 / 0.75); }
`;

export function createNavArrows(onStep: (step: NavStep) => void): NavArrows {
  const controller = new AbortController();
  const { signal } = controller;
  const host = document.createElement('div');
  host.setAttribute(WTV_UI_ATTR, '');
  host.style.cssText =
    'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; margin: 0; padding: 0; border: 0; background: transparent; overflow: visible; pointer-events: none; z-index: 2147483647;';
  host.popover = 'manual';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const box = document.createElement('div');

  const make = (className: string, label: string, svg: string, step: () => NavStep) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = svg;
    // Keep the page from seeing these (players pause / open menus on clicks).
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
      b.addEventListener(type, (e) => e.stopPropagation(), { signal });
    }
    b.addEventListener(
      'click',
      () => {
        b.blur();
        onStep(step());
      },
      { signal },
    );
    return b;
  };
  const prev = make('prev', 'Previous entry', ARROW('M15 5l-7 7 7 7'), () => 'previous');
  const next = make('next', 'Next entry', ARROW('M9 5l7 7-7 7'), () => 'next');
  const prune = make('prune', '', TRASH, () => (prune.getAttribute('aria-pressed') === 'true' ? 'unprune' : 'prune'));
  prune.hidden = true;
  const toastBox = document.createElement('div');
  toastBox.className = 'toast';
  toastBox.setAttribute('role', 'status');
  const toastIcon = document.createElement('span');
  toastIcon.className = 'icon';
  const toastText = document.createElement('div');
  toastText.className = 'text';
  const toastTitle = document.createElement('div');
  toastTitle.className = 'title';
  const toastDetail = document.createElement('div');
  toastDetail.className = 'detail';
  toastText.append(toastTitle, toastDetail);
  toastBox.append(toastIcon, toastText);
  box.append(prev, next, prune, toastBox);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  root.append(style, box);

  let sleepTimer: ReturnType<typeof setTimeout> | undefined;

  /** Re-enter the top layer, above whatever entered it since. */
  function raise(): void {
    if (signal.aborted) return;
    if (!host.isConnected) (document.documentElement ?? document).append(host);
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch {
      // Fixed + max z-index still covers most pages.
    }
  }

  function wake(): void {
    if (signal.aborted || host.hasAttribute('data-suspended')) return;
    if (!box.classList.contains('awake')) {
      raise();
      box.classList.add('awake');
    }
    if (sleepTimer !== undefined) clearTimeout(sleepTimer);
    sleepTimer = setTimeout(() => box.classList.remove('awake'), AWAKE_MS);
  }

  document.addEventListener('mousemove', wake, { capture: true, passive: true, signal });
  document.addEventListener('fullscreenchange', raise, { signal });
  const off = onRestacked(raise);
  signal.addEventListener('abort', off);
  raise();

  return {
    update(canPrevious) {
      prev.hidden = !canPrevious;
    },
    setPruned(pruned) {
      prune.hidden = pruned === null;
      prune.setAttribute('aria-pressed', String(pruned === true));
      const label = pruned
        ? 'Pruned: every playlist skips it. Click to bring it back'
        : 'Prune: skip this in every playlist from now on (and go to the next)';
      prune.title = label;
      prune.setAttribute('aria-label', label);
    },
    toast(toast) {
      if (signal.aborted) return;
      toastBox.dataset.tone = toast.tone;
      toastIcon.innerHTML = TOAST_ICONS[toast.tone];
      toastTitle.textContent = toast.text;
      toastTitle.title = toast.text;
      toastDetail.textContent = toast.detail ?? '';
      toastDetail.hidden = !toast.detail;
      raise();
      toastBox.classList.remove('show');
      void toastBox.offsetWidth; // Start the fade again.
      toastBox.classList.add('show');
      if (toastTimer !== undefined) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastBox.classList.remove('show'), TOAST_MS);
    },
    poke: wake,
    suspend(on) {
      host.toggleAttribute('data-suspended', on);
      if (!on) raise();
    },
    remove() {
      controller.abort();
      if (sleepTimer !== undefined) clearTimeout(sleepTimer);
      if (toastTimer !== undefined) clearTimeout(toastTimer);
      host.remove();
    },
  };
}

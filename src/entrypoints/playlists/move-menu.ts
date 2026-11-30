/**
 * The Move menu over an entry: one big button per playlist, the ones moved to lately
 * nearest the pointer, then every playlist by name, then New playlist….
 *
 * It opens beside its button, below it when it fits (recent ones at the top), else above
 * it with the order flipped (recent ones at the bottom), so the likely picks are always
 * the closest. Escape, a click elsewhere, or scrolling the page closes it; ↑ / ↓ move
 * between the items.
 */

export interface MenuPlaylist {
  id: string;
  name: string;
  /** "12 entries", shown faintly beside the name. */
  detail?: string;
}

export interface MoveMenuOptions {
  /** "Move to" / "Copy to". */
  verb: string;
  recent: readonly MenuPlaylist[];
  all: readonly MenuPlaylist[];
  /** A playlist's id; null: New playlist…. */
  onPick: (id: string | null) => void;
}

const GAP = 4;
const MARGIN = 8;

let open: { menu: HTMLElement; anchor: HTMLElement; close: () => void } | null = null;

export function closeMoveMenu(): void {
  open?.close();
}

/** Open (or, from the same button, close) the menu. */
export function toggleMoveMenu(anchor: HTMLElement, options: MoveMenuOptions): void {
  const again = open?.anchor === anchor;
  closeMoveMenu();
  if (!again) show(anchor, options);
}

function item(p: MenuPlaylist, onPick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'move-item';
  b.setAttribute('role', 'menuitem');
  const name = document.createElement('span');
  name.className = 'move-name';
  name.textContent = p.name;
  b.append(name);
  if (p.detail) {
    const detail = document.createElement('span');
    detail.className = 'move-detail';
    detail.textContent = p.detail;
    b.append(detail);
  }
  b.addEventListener('click', onPick);
  return b;
}

function heading(text: string): HTMLElement {
  const h = document.createElement('div');
  h.className = 'move-heading';
  h.textContent = text;
  return h;
}

function show(anchor: HTMLElement, { verb, recent, all, onPick }: MoveMenuOptions): void {
  const menu = document.createElement('div');
  menu.className = 'move-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', verb);

  const pick = (id: string | null) => () => {
    closeMoveMenu();
    onPick(id);
  };
  const recentItems = recent.map((p) => item(p, pick(p.id)));
  const allItems = all.map((p) => item(p, pick(p.id)));
  const fresh = item({ id: '', name: 'New playlist…' }, pick(null));
  fresh.classList.add('move-new');
  const recentPart = document.createElement('div');
  recentPart.className = 'move-part';
  const allPart = document.createElement('div');
  allPart.className = 'move-part';
  const allHeading = heading(recent.length > 0 ? 'All playlists' : verb);

  // Laid out downward first, to measure; flipped if it fits better above.
  if (recent.length > 0) recentPart.append(heading(`${verb} · recent`), ...recentItems);
  allPart.append(allHeading, ...allItems, fresh);
  menu.append(recentPart, allPart);
  menu.style.visibility = 'hidden';
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const below = innerHeight - r.bottom - GAP - MARGIN;
  const above = r.top - GAP - MARGIN;
  const up = menu.scrollHeight > below && above > below;
  menu.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
  if (up) {
    // Mirrored: the most recent at the bottom, by the button; New playlist… farthest away.
    if (recent.length > 0) recentPart.replaceChildren(heading(`${verb} · recent`), ...recentItems.reverse());
    allPart.replaceChildren(allHeading, fresh, ...allItems);
    menu.replaceChildren(allPart, recentPart);
    menu.classList.add('up');
    menu.style.bottom = `${innerHeight - r.top + GAP}px`;
  } else {
    menu.style.top = `${r.bottom + GAP}px`;
  }
  const width = menu.offsetWidth;
  menu.style.left = `${Math.min(Math.max(MARGIN, r.right - width), innerWidth - width - MARGIN)}px`;
  menu.style.visibility = '';
  if (up) menu.scrollTop = menu.scrollHeight;

  const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('.move-item'));
  // The nearest item, for the keyboard.
  (up ? items().at(-1) : items()[0])?.focus({ preventScroll: true });

  const onDown = (e: PointerEvent) => {
    const target = e.target as Node;
    if (!menu.contains(target) && !anchor.contains(target)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      anchor.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[at === -1 ? 0 : next]?.focus();
    }
  };
  const onScroll = (e: Event) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const close = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', close);
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    if (open?.menu === menu) open = null;
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('scroll', onScroll, true);
  addEventListener('resize', close);
  anchor.setAttribute('aria-expanded', 'true');
  open = { menu, anchor, close };
}

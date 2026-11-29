let layoutInstalled = false;
let originalGetBoundingClientRect: typeof Element.prototype.getBoundingClientRect;

/** jsdom has no layout; give visible elements a non-zero box unless display:none on an ancestor. */
export function installLoginTestLayout(): void {
  if (layoutInstalled) return;
  layoutInstalled = true;
  originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;

  const ancestorHidden = (el: Element): boolean => {
    let node: Element | null = el;
    while (node) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none') return true;
      node = node.parentElement;
    }
    return false;
  };

  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element): DOMRect {
    const style = window.getComputedStyle(this);
    if (style.display === 'none' || style.visibility === 'hidden' || ancestorHidden(this)) {
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect;
    }
    return {
      width: 200,
      height: 30,
      top: 0,
      left: 0,
      right: 200,
      bottom: 30,
      x: 0,
      y: 0,
    } as DOMRect;
  };
}

export function restoreLoginTestLayout(): void {
  if (!layoutInstalled) return;
  Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
  layoutInstalled = false;
}

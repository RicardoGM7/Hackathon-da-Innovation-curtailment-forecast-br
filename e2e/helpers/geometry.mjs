/**
 * False-positive-free DOM geometry probe, touch-target audit, and risk-color classifier
 * implementing TEST_INFRA.md & Explorer 2 specifications.
 */

export async function runGeometryProbe(page, options = {}) {
  const { tolerancePx = 2 } = options;

  const report = await page.evaluate(
    async ({ tol }) => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const violations = [];

      // 1. Horizontal scroll check
      const docScrollW = document.documentElement.scrollWidth;
      const bodyScrollW = document.body ? document.body.scrollWidth : 0;
      if (docScrollW > vw + 1 || bodyScrollW > vw + 1) {
        violations.push({
          type: 'horizontal-overflow',
          detail: `scrollWidth=${Math.max(docScrollW, bodyScrollW)} > innerWidth=${vw}`,
        });
      }

      function parseAlpha(bgColor) {
        if (!bgColor || bgColor === 'transparent') return 0;
        const m = bgColor.match(/rgba?\(([^)]+)\)/);
        if (!m) return 1;
        const parts = m[1].split(',').map((s) => s.trim());
        if (parts.length < 4) return 1;
        const a = parseFloat(parts[3]);
        return Number.isFinite(a) ? a : 1;
      }

      function isElementVisible(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.closest('[aria-hidden="true"], [inert]')) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (parseFloat(style.opacity) <= 0) return false;
        if (style.clip === 'rect(0px, 0px, 0px, 0px)') return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        // Skip visually-hidden sr-only 1x1 / 2x2 elements
        if (rect.width <= 2 && rect.height <= 2 && style.overflow === 'hidden') return false;
        return true;
      }

      function getEffectiveRect(el) {
        const raw = el.getBoundingClientRect();
        let left = raw.left;
        let top = raw.top;
        let right = raw.right;
        let bottom = raw.bottom;

        let cur = el.parentElement;
        while (cur && cur !== document.documentElement) {
          const cs = getComputedStyle(cur);
          const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflowX === 'auto' || cs.overflowX === 'scroll';
          const clipsY = cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.overflowY === 'auto' || cs.overflowY === 'scroll';
          if (clipsX || clipsY) {
            const p = cur.getBoundingClientRect();
            if (clipsX) {
              left = Math.max(left, p.left);
              right = Math.min(right, p.right);
            }
            if (clipsY) {
              top = Math.max(top, p.top);
              bottom = Math.min(bottom, p.bottom);
            }
          }
          cur = cur.parentElement;
        }

        const width = right - left;
        const height = bottom - top;
        if (width <= 0.5 || height <= 0.5) return null;
        return { left, top, right, bottom, width, height };
      }

      function isExcludedMapOrWrapper(el) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'canvas') return true;
        if (el.closest('.maplibregl-map, .maplibregl-canvas-container')) {
          if (
            el.classList.contains('maplibregl-map') ||
            el.classList.contains('maplibregl-canvas-container') ||
            tag === 'canvas'
          ) {
            return true;
          }
        }
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const isFullScreen = rect.width >= vw * 0.85 && rect.height >= vh * 0.85;
        if (isFullScreen && !el.matches(INTERACTIVE_SELECTOR) && !hasDirectText(el)) {
          return true;
        }
        if (isFullScreen && (parseAlpha(style.backgroundColor) === 0 || style.pointerEvents === 'none')) {
          return true;
        }
        // Exclude map wrapper containers whose primary content is a map canvas
        if (!el.matches(INTERACTIVE_SELECTOR) && !hasDirectText(el)) {
          const mapChild = el.querySelector('canvas, .maplibregl-map');
          if (mapChild) {
            const mRect = mapChild.getBoundingClientRect();
            const elArea = rect.width * rect.height;
            const mArea = mRect.width * mRect.height;
            if (elArea > 0 && mArea / elArea >= 0.65) {
              return true;
            }
          }
        }
        return false;
      }

      function hasScrollableAncestor(el, axis) {
        let cur = el.parentElement;
        while (cur && cur !== document.documentElement) {
          const cs = getComputedStyle(cur);
          const prop = axis === 'x' ? cs.overflowX : cs.overflowY;
          if (prop === 'auto' || prop === 'scroll') {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      }

      function hasDirectText(el) {
        for (const node of el.childNodes) {
          if (node.nodeType === 3 && node.textContent && node.textContent.trim().length > 0) {
            return true;
          }
        }
        return false;
      }

      function describeEl(el) {
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute('role');
        const aria = el.getAttribute('aria-label');
        const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        return `${tag}${role ? `[role=${role}]` : ''}${aria ? `(${aria})` : txt ? `("${txt}")` : ''}`;
      }

      const INTERACTIVE_SELECTOR =
        'button, input, select, textarea, a[href], [role="button"], [role="switch"], [role="tab"], [role="combobox"]';

      // 2. Viewport clipping & internal text truncation
      const inspectCandidates = document.querySelectorAll(
        `${INTERACTIVE_SELECTOR}, h1, h2, h3, h4, [role="dialog"]`
      );

      for (const el of inspectCandidates) {
        if (!isElementVisible(el)) continue;
        if (el.closest('svg')) continue;
        const rect = getEffectiveRect(el);
        if (!rect) continue;

        // Only check elements that intersect the viewport vertically
        if (rect.bottom > 0 && rect.top < vh) {
          const scrollXAnc = hasScrollableAncestor(el, 'x');
          if (scrollXAnc) {
            const ancRect = scrollXAnc.getBoundingClientRect();
            if (ancRect.left < -1 || ancRect.right > vw + 1) {
              violations.push({
                type: 'viewport-clip-x',
                element: describeEl(scrollXAnc),
                rect: { left: ancRect.left, right: ancRect.right, vw },
              });
            }
          } else if (rect.left < -1 || rect.right > vw + 1) {
            violations.push({
              type: 'viewport-clip-x',
              element: describeEl(el),
              rect: { left: rect.left, right: rect.right, vw },
            });
          }

          const scrollYAnc = hasScrollableAncestor(el, 'y');
          const isTallBottomContainer = rect.height > vh * 0.4 && getComputedStyle(el).position === 'fixed';
          if (!scrollYAnc && !isTallBottomContainer) {
            if (rect.top < -1 || rect.bottom > vh + 1) {
              violations.push({
                type: 'viewport-clip-y',
                element: describeEl(el),
                rect: { top: rect.top, bottom: rect.bottom, vh },
              });
            }
          }
        }
      }

      // Internal text truncation & vertical/ellipsis clipping check
      const allVisible = document.querySelectorAll('*');
      for (const el of allVisible) {
        if (el.closest('svg')) continue;
        if (!isElementVisible(el)) continue;
        const style = getComputedStyle(el);
        const isControl = el.matches('button, [role="button"], [role="tab"], [role="switch"]');

        if (
          style.overflowX === 'hidden' &&
          style.textOverflow !== 'ellipsis' &&
          (hasDirectText(el) || isControl)
        ) {
          if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
            violations.push({
              type: 'text-truncation',
              element: describeEl(el),
              detail: `scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth}`,
            });
          }
        }

        // Ellipsis clipping inside tight/crushed interactive controls
        if (
          isControl &&
          style.textOverflow === 'ellipsis' &&
          el.clientWidth > 0 &&
          (el.scrollWidth > el.clientWidth + 2 || el.offsetWidth < el.scrollWidth - 2) &&
          (el.clientWidth < 180 || el.scrollWidth > el.clientWidth * 1.25)
        ) {
          violations.push({
            type: 'text-truncation',
            element: describeEl(el),
            detail: `ellipsis clip: scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth} (offsetWidth=${el.offsetWidth})`,
          });
        }

        // Vertical text wrapping clipping on interactive controls
        if (
          el.matches('button, [role="button"], [role="tab"], [role="switch"], a[href]') &&
          el.clientHeight > 0 &&
          el.scrollHeight > el.clientHeight + 2 &&
          (style.overflowY === 'hidden' ||
            style.overflowY === 'clip' ||
            style.maxHeight !== 'none' ||
            el.clientHeight <= 52)
        ) {
          violations.push({
            type: 'text-truncation',
            element: describeEl(el),
            detail: `vertical clip: scrollHeight=${el.scrollHeight} > clientHeight=${el.clientHeight}`,
          });
        }
      }

      // 3. Layer-partitioned sibling bounding-box overlap check
      const openOverlays = Array.from(
        document.querySelectorAll('[role="dialog"], [role="listbox"]')
      ).filter((el) => isElementVisible(el));

      const baseLeaves = [];
      const overlayGroups = new Map(openOverlays.map((ov) => [ov, []]));

      for (const el of allVisible) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'html' || tag === 'body' || tag === 'script' || tag === 'style') continue;
        if (tag !== 'svg' && el.closest('svg')) continue;
        if (isExcludedMapOrWrapper(el)) continue;
        if (!isElementVisible(el)) continue;

        const style = getComputedStyle(el);
        if (style.pointerEvents === 'none' && !hasDirectText(el) && tag !== 'svg') continue;

        const hasVisibleBorder =
          parseFloat(style.borderTopWidth) > 0 ||
          parseFloat(style.borderRightWidth) > 0 ||
          parseFloat(style.borderBottomWidth) > 0 ||
          parseFloat(style.borderLeftWidth) > 0;
        const hasVisibleBg = parseAlpha(style.backgroundColor) > 0.01;
        const isPanelTagOrClass = el.matches(
          'section, article, header, footer, aside, [role="region"], [class*="card"]'
        );
        const containsOverlay = openOverlays.some((ov) => el.contains(ov) && el !== ov);
        const isPanelContainer =
          !containsOverlay && (isPanelTagOrClass || hasVisibleBorder || hasVisibleBg);

        const isSemanticLeaf =
          el.matches(INTERACTIVE_SELECTOR) ||
          tag === 'svg' ||
          hasDirectText(el) ||
          isPanelContainer;

        if (!isSemanticLeaf) continue;

        const eff = getEffectiveRect(el);
        if (!eff || eff.width <= 1 || eff.height <= 1) continue;
        // Skip off-viewport scrolled-below-fold items (e.g., peek sheet offscreen items)
        if (eff.bottom <= 0 || eff.top >= vh || eff.right <= 0 || eff.left >= vw) continue;

        const parentOverlay = openOverlays.find((ov) => ov.contains(el) && ov !== el);
        if (parentOverlay) {
          overlayGroups.get(parentOverlay).push({ el, eff });
        } else if (!openOverlays.some((ov) => ov === el)) {
          baseLeaves.push({ el, eff });
        }
      }

      function checkLayerOverlaps(items, layerName) {
        for (let i = 0; i < items.length; i++) {
          for (let j = i + 1; j < items.length; j++) {
            const a = items[i];
            const b = items[j];
            if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
            const ix =
              Math.max(0, Math.min(a.eff.right, b.eff.right) - Math.max(a.eff.left, b.eff.left));
            const iy =
              Math.max(0, Math.min(a.eff.bottom, b.eff.bottom) - Math.max(a.eff.top, b.eff.top));
            if (ix > tol && iy > tol) {
              violations.push({
                type: 'sibling-overlap',
                layer: layerName,
                overlapPx: { ix: Math.round(ix), iy: Math.round(iy) },
                a: { desc: describeEl(a.el), rect: a.eff },
                b: { desc: describeEl(b.el), rect: b.eff },
              });
            }
          }
        }
      }

      checkLayerOverlaps(baseLeaves, 'base');
      for (const [ov, items] of overlayGroups.entries()) {
        checkLayerOverlaps(items, describeEl(ov));
      }

      return {
        ok: violations.length === 0,
        viewport: { vw, vh },
        violations,
      };
    },
    { tol: tolerancePx }
  );

  return report;
}

export async function runTouchTargetAudit(page, { minSize = 44 } = {}) {
  return page.evaluate(
    ({ min }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const selector =
        'button, input, select, a[href], [role="button"], [role="switch"], [role="tab"], [role="combobox"]';
      const violations = [];

      for (const el of document.querySelectorAll(selector)) {
        if (el.closest('[aria-hidden="true"], [inert]')) continue;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) <= 0) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        // Skip off-screen elements
        if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) continue;

        if (rect.width < min - 0.5 || rect.height < min - 0.5) {
          violations.push({
            element: `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `(${el.getAttribute('aria-label')})` : ''} "${(el.textContent || '').trim().slice(0, 30)}"`,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            minSize: min,
          });
        }
      }

      return {
        ok: violations.length === 0,
        violations,
      };
    },
    { min: minSize }
  );
}

export function classifyRiskColor(cssColor) {
  if (!cssColor) return 'neutral';
  const m = cssColor.match(/rgba?\(([^)]+)\)/);
  if (!m) return 'neutral';
  const parts = m[1].split(',').map((s) => Number(s.trim()));
  const [r, g, b] = parts;
  const a = parts.length >= 4 ? parts[3] : 1;
  if (!Number.isFinite(a) || a <= 0) return 'neutral';

  if (
    g >= 170 &&
    b >= 180 &&
    g > r + 60 &&
    b > r + 60 &&
    Math.abs(b - g) < 80
  ) {
    return 'cyan';
  }
  if (b >= 150 && b > r + 60 && (b > g + 60 || g < 160)) {
    return 'blue';
  }
  if (r > b + 40 && g > b + 40 && r >= 180) return 'amber';
  if (r > g + 40 && r > b + 40) return 'coral';
  return 'neutral';
}

export async function inspectRiskBuckets(locator) {
  const colors = await locator.evaluate((root) => {
    const out = [];
    const nodes = [root, ...root.querySelectorAll('*')];
    for (const node of nodes) {
      const cs = getComputedStyle(node);
      out.push(cs.color, cs.backgroundColor, cs.borderTopColor, cs.fill, cs.stroke);
    }
    return out;
  });

  const buckets = new Set();
  for (const c of colors) {
    const bucket = classifyRiskColor(c);
    if (bucket !== 'neutral') {
      buckets.add(bucket);
    }
  }
  return [...buckets];
}

export async function inspectRowRiskBadgeBuckets(rowLocator) {
  const colors = await rowLocator.evaluate((root) => {
    function collectColors(el) {
      const out = [];
      const nodes = [el, ...el.querySelectorAll('*')];
      for (const node of nodes) {
        const cs = getComputedStyle(node);
        out.push(cs.color, cs.backgroundColor, cs.borderTopColor, cs.fill, cs.stroke);
      }
      return out;
    }

    const all = [root, ...root.querySelectorAll('*')];
    const pctNodes = all.filter((el) => {
      const txt = (el.textContent || '').trim();
      if (!/\b\d+\s*%/.test(txt)) return false;
      return !Array.from(el.children).some((ch) => /\b\d+\s*%/.test((ch.textContent || '').trim()));
    });

    if (pctNodes.length === 0) {
      return collectColors(root);
    }

    const badge = pctNodes[pctNodes.length - 1];
    const out = collectColors(badge);
    const parent = badge.parentElement;
    if (parent && parent !== root) {
      const parentTxt = (parent.textContent || '').trim();
      if (parentTxt.length <= 16) {
        out.push(...collectColors(parent));
      }
    }
    return out;
  });

  const buckets = new Set();
  for (const c of colors) {
    const bucket = classifyRiskColor(c);
    if (bucket !== 'neutral') {
      buckets.add(bucket);
    }
  }
  if (buckets.size === 0) {
    return inspectRiskBuckets(rowLocator);
  }
  return [...buckets];
}

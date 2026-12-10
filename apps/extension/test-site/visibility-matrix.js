// AUTHORED-BY Claude Fable 5.2
// Cases for e2e/tests/formfill-visibility.spec.ts. `F` is the field under test.
// Query: ?shell=body|div makes an inner element the page's scroller; ?clobber=document
// adds named elements that shadow the document's own properties.
const F = '<input autocomplete="email" aria-label="Email">';
const field = (style) => `<input autocomplete="email" aria-label="Email" style="${style}">`;
const wrap = (style, inner = F) => `<div style="${style}">${inner}</div>`;

const hidden = {
  'opacity-field': field('opacity:0'),
  'opacity-ancestor': wrap('opacity:0'),
  'opacity-nested': wrap('opacity:0.3', wrap('opacity:0.3')),
  'filter-opacity': wrap('filter:opacity(0)'),
  'zero-size-wrapper': wrap('width:0;height:0;overflow:hidden'),
  'zero-size-field': field('width:0;height:0;padding:0;border:0'),
  'thin-field': field('height:2px;padding:0;border:0'),
  'max-height': wrap('max-height:0;overflow:hidden'),
  'clip-path-wrapper': wrap('clip-path:inset(100%);position:absolute'),
  'clip-path-field': field('clip-path:inset(50%)'),
  'clip-path-circle': wrap('clip-path:circle(0)'),
  'clip-path-scaled': wrap('transform:scale(2);width:200px;clip-path:inset(0 100px 0 100px)'),
  'clip-rect': field('position:absolute;clip:rect(0,0,0,0)'),
  'visually-hidden': field(
    'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0',
  ),
  'offscreen-left': field('position:absolute;left:-9999px'),
  'offscreen-top': field('position:absolute;top:-9999px'),
  'offscreen-fixed': field('position:fixed;top:-9999px'),
  'offscreen-transform': wrap('transform:translateX(-200vw)'),
  'scale-zero-wrapper': wrap('transform:scale(0)'),
  'scale-zero-field': field('transform:scale(0)'),
  'clipped-below': wrap(
    'height:20px;overflow:hidden',
    `<div style="height:20px">Your name</div>${F}`,
  ),
  'unreachable-in-scroller': wrap(
    'position:relative;height:100px;overflow:auto',
    `<div style="height:1000px"></div>${field('position:absolute;top:-500px')}`,
  ),
  'paint-containment': wrap('contain:paint;width:0;height:0'),
  'positioned-zero-box': wrap(
    'position:relative;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'content-visibility': wrap('content-visibility:hidden'),
  // Chromium serialises this as `opacity(1e-07)`.
  'filter-opacity-exponent': wrap('filter:opacity(0.0000001)'),
  'filter-opacity-exponent-field': field('filter:blur(0) opacity(0.0000001)'),
  'filter-url': `<svg width="0" height="0" style="position:absolute"><filter id="flood"><feFlood flood-opacity="0"/></filter></svg>${wrap('filter:url(#flood)')}`,
  'backface-field': field('transform:rotateY(180deg);backface-visibility:hidden'),
  'backface-wrapper': wrap('transform:rotateY(180deg);backface-visibility:hidden'),
  'backface-rotate-property': wrap('rotate:y 180deg;backface-visibility:hidden'),
  'backface-under-turned-ancestor': wrap(
    'transform:rotateY(180deg);transform-style:preserve-3d',
    wrap('backface-visibility:hidden'),
  ),
  'translate-zero-box': wrap(
    'translate:0 .001px;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'rotate-zero-box': wrap(
    'rotate:0.001deg;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'scale-zero-box': wrap(
    'scale:1.0001;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'preserve-3d-zero-box': wrap(
    'transform-style:preserve-3d;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'will-change-translate-zero-box': wrap(
    'will-change:translate;overflow:hidden;width:0;height:0',
    field('position:absolute'),
  ),
  'content-visibility-auto-zero-box': wrap('content-visibility:auto;width:0;height:0'),
  'svg-zero-size': `<svg width="0" height="0"><foreignObject width="300" height="40">${F}</foreignObject></svg>`,
  'svg-zero-size-positioned': `<svg width="0" height="0"><foreignObject width="300" height="40">${field('position:absolute')}</foreignObject></svg>`,
  'mask-image': wrap('mask-image:linear-gradient(transparent,transparent)'),
  'mask-image-field': field('mask-image:linear-gradient(transparent,transparent)'),
  'webkit-mask-image': wrap('-webkit-mask-image:linear-gradient(transparent,transparent)'),
  'mask-svg': `<svg width="0" height="0" style="position:absolute"><mask id="none"></mask></svg>${wrap('mask:url(#none)')}`,
};

const visible = {
  plain: F,
  'floating-label': `<div style="position:relative;width:240px">
    <label style="position:absolute;left:8px;top:2px;width:100%;pointer-events:none">Email</label>
    <span style="position:absolute;right:4px;top:2px">@</span>
    <input autocomplete="email" aria-label="Email" style="width:100%;box-sizing:border-box"></div>`,
  'covering-outline': `<div style="position:relative;display:inline-block">${F}
    <fieldset style="position:absolute;inset:0;margin:0;pointer-events:none"></fieldset></div>`,
  'below-fold-of-scroller': wrap(
    'height:100px;overflow:auto',
    `<div style="height:1000px">Scroll down</div>${F}`,
  ),
  'scrolled-past-in-scroller': wrap(
    'height:100px;overflow:auto',
    `${F}<div style="height:1000px">Scroll up</div>`,
  ),
  'rtl-scroller': `<div dir="rtl" style="width:200px;overflow:auto;white-space:nowrap">
    <span style="display:inline-block;width:1000px">نص</span>${F}</div>`,
  'reversed-scroller': wrap(
    'height:100px;overflow:auto;display:flex;flex-direction:column-reverse',
    `<div style="height:1000px;flex:none">Newest first</div>${F}`,
  ),
  'below-fold-of-document': wrap('margin-top:3000px'),
  'half-transparent': wrap('opacity:0.5'),
  'fitting-overflow-hidden': wrap('overflow:hidden;border-radius:8px;padding:4px'),
  'escapes-static-clip': wrap(
    'position:relative;height:30px',
    wrap('overflow:hidden;height:0', field('position:absolute;top:0;left:0')),
  ),
  'fixed-in-view': field('position:fixed;right:10px;bottom:10px'),
  'display-contents': wrap('display:contents;overflow:hidden;clip-path:inset(100%)'),
  'clip-path-none-cut': wrap('clip-path:inset(0)'),
  'scaled-down': wrap('transform:scale(0.8);transform-origin:left'),
  'inline-wrapper': `<span style="overflow:hidden">${F}</span>`,
  'filter-harmless': wrap(
    'filter:blur(0.2px) drop-shadow(1px 1px 2px rgba(0,0,0,.5)) opacity(.9)',
  ),
  // The old rendering hack: a flat transform, so no back face can show.
  'backface-flat-transform': wrap('backface-visibility:hidden;transform:translateZ(0)'),
  'backface-flat-rotate': wrap('backface-visibility:hidden;rotate:2deg'),
  'turned-with-both-faces': wrap('width:260px;transform:perspective(800px) rotateY(20deg)'),
  'svg-sized': `<svg width="320" height="40"><foreignObject width="320" height="40">${F}</foreignObject></svg>`,
  'translate-card': wrap('translate:2px 0;overflow:hidden;padding:4px'),
  'mask-none': wrap('mask-image:none'),
};

// A control named after a built-in property shadows it on its form. Inside an inert
// wrapper every one of these must stay refused; without the wrapper the field must stay
// fillable, since a name must not stop the scan either.
const names = [
  'assignedSlot',
  'parentNode',
  'parentElement',
  'host',
  'getRootNode',
  'getAttribute',
  'hasAttribute',
  'matches',
  'closest',
  'namespaceURI',
  'nodeType',
  'isConnected',
  'elements',
  'shadowRoot',
  'ownerDocument',
  'getBoundingClientRect',
  'scrollTop',
  'tagName',
];
const clobber = (name) =>
  `<input type="hidden" name="${name}"><input type="hidden" name="${name}">${F}`;

const cases = [];
for (const [name, html] of Object.entries(hidden)) cases.push({ name, expect: 'refused', html });
for (const [name, html] of Object.entries(visible)) cases.push({ name, expect: 'filled', html });
for (const name of names) {
  cases.push({ name: `inert-${name}`, expect: 'refused', html: clobber(name), inert: true });
  cases.push({ name: `named-${name}`, expect: 'filled', html: clobber(name) });
}

const query = new URLSearchParams(location.search);
const shell = query.get('shell');
if (shell) {
  const style = document.createElement('style');
  style.textContent =
    shell === 'body'
      ? 'html{height:100%;overflow:hidden}body{height:100%;margin:0;overflow:auto}'
      : 'html,body{height:100%;margin:0;overflow:hidden}#cases{height:60%;overflow:auto}';
  document.head.append(style);
}
const container = document.getElementById('cases');
for (const { name, expect, html, inert } of cases) {
  for (const tree of ['light', 'shadow']) {
    const section = document.createElement('section');
    section.style.cssText = 'position:relative;min-height:30px';
    const markup = `<form data-case="${name}" data-tree="${tree}" data-expect="${expect}">${html}</form>`;
    const content = inert ? `<div inert>${markup}</div>` : markup;
    if (tree === 'light') section.innerHTML = content;
    else {
      const host = document.createElement('x-case');
      host.attachShadow({ mode: 'open' }).innerHTML = content;
      section.append(host);
    }
    container.append(section);
  }
}
window.caseCount = cases.length * 2;
// Last: from here on the page's own `document.body`, `document.createElement` and the
// rest are images.
if (query.get('clobber') === 'document') {
  const images = [
    'defaultView',
    'createTreeWalker',
    'querySelectorAll',
    'forms',
    'createElement',
    'activeElement',
    'addEventListener',
    'documentElement',
    'scrollingElement',
    'nodeType',
    'body',
  ].map((name) => Object.assign(document.createElement('img'), { name, alt: '' }));
  container.append(...images);
}


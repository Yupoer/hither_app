// Kit page helper: paints swatches from the live CSS variables and, when a page is
// framed by design-system.html, reports its height so the frame fits it.
// <div data-tokens="--a --b"> expands to one swatch per token; values are read in place,
// so a swatch inside [data-theme="day"] shows that theme's value.
for (const row of document.querySelectorAll('[data-tokens]')) {
  for (const name of row.dataset.tokens.trim().split(/\s+/)) {
    const figure = document.createElement('figure');
    figure.className = 'kit-swatch';
    figure.dataset.token = name;
    row.append(figure);
  }
}
for (const el of document.querySelectorAll('[data-token]')) {
  const name = el.dataset.token;
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  el.innerHTML = `<span><i style="background: var(${name})"></i></span><figcaption>${name}<span class="kit-label">${value}</span></figcaption>`;
}
for (const el of document.querySelectorAll('[data-value]')) {
  el.textContent = getComputedStyle(el).getPropertyValue(el.dataset.value).trim();
}

if (window.parent !== window) {
  document.documentElement.classList.add('is-framed');
  const report = () => window.parent.postMessage({ kitHeight: Math.ceil(document.body.getBoundingClientRect().height) }, '*');
  window.addEventListener('load', report);
  new ResizeObserver(report).observe(document.body);
}

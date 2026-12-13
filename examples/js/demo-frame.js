// A sandboxed example sends only its own lifecycle and shareable filter values.
(() => {
  if (self === top || new URLSearchParams(location.search).get('embed') !== 'gallery') return;
  const root = document.documentElement;
  const caseId = location.pathname.split('/').pop().replace(/\.html$/, '');
  const origin = location.protocol === 'file:' ? '*' : new URL(location.href).origin;
  const send = (name, query) =>
    parent.postMessage({ type: 'mapdataflow:' + name, caseId, query }, origin);
  root.dataset.embedded = 'true';
  document.addEventListener('mapdataflow:filter', (event) => {
    send('filter', new URLSearchParams(event.detail).toString());
  });
  document.addEventListener('DOMContentLoaded', () => {
    const status = document.getElementById('status');
    const kind = root.dataset.demoKind;
    const observer = new MutationObserver(check);
    let failed = false;
    function check() {
      const ready = {
        globe: document.body.dataset.globeReady,
        standard: status.dataset.state === 'rendered',
        mountain: document.body.dataset.sceneReady,
        itinerary: document.getElementById('list')?.childElementCount,
        story: document.getElementById('marks')?.childElementCount,
        'map-demo': document.body.dataset.mapReady,
      }[kind];
      if (ready) {
        observer.disconnect();
        send('ready');
      } else if (!failed && (document.body.dataset.sceneError || /无法显示|失败|不完整/.test(status.textContent))) {
        failed = true;
        send('failed');
      }
    }
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-globe-ready', 'data-scene-ready', 'data-scene-error', 'data-map-ready'] });
    observer.observe(status, { attributes: true, childList: true });
    for (const name of ['list', 'marks']) {
      const container = document.getElementById(name);
      if (container) observer.observe(container, { childList: true });
    }
    check();
  });
})();

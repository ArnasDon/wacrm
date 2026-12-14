/*! DaniConnect embed loader — public widget id is not a secret. */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var publicId = script.getAttribute('data-widget');
  if (!publicId) {
    console.warn('[DaniConnect] data-widget attribute required');
    return;
  }
  var srcBase = script.getAttribute('data-base') || script.src.replace(/\/[^/]*$/, '');
  var width = script.getAttribute('data-width') || '360';
  var height = script.getAttribute('data-height') || '520';

  function mount() {
    if (document.getElementById('daniconnect-widget-frame')) return;
    var iframe = document.createElement('iframe');
    iframe.id = 'daniconnect-widget-frame';
    iframe.title = 'Chat';
    iframe.src = srcBase.replace(/\/$/, '') + '/widget/' + encodeURIComponent(publicId) + '/embed';
    iframe.setAttribute('allow', 'clipboard-write');
    iframe.style.cssText =
      'position:fixed;right:16px;bottom:16px;width:' +
      width +
      'px;height:' +
      height +
      'px;border:1px solid #3f3f46;border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.45);z-index:2147483000;background:#0b0b0f;';
    document.body.appendChild(iframe);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();

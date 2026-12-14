/*! DaniConnect embed loader — public widget id is not a secret. */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var publicId = script.getAttribute('data-widget');
  if (!publicId) {
    console.warn('[DaniConnect] data-widget attribute required');
    return;
  }
  var srcBase =
    script.getAttribute('data-base') || script.src.replace(/\/[^/]*$/, '');
  var brand = script.getAttribute('data-color') || '#2563eb';
  var openByDefault = script.getAttribute('data-open') === 'true';

  var PANEL_ID = 'daniconnect-widget-panel';
  var FRAME_ID = 'daniconnect-widget-frame';
  var BTN_ID = 'daniconnect-widget-launcher';
  var STYLE_ID = 'daniconnect-widget-style';

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '#' +
      PANEL_ID +
      '{position:fixed;top:0;right:0;bottom:0;width:min(420px,100vw);height:100vh;z-index:2147483000;' +
      'display:flex;flex-direction:column;transform:translateX(105%);opacity:0;pointer-events:none;' +
      'transition:transform .28s cubic-bezier(.22,1,.36,1),opacity .2s ease;' +
      'box-shadow:-12px 0 40px rgba(0,0,0,.28);background:#0b0b0f;}' +
      '#' +
      PANEL_ID +
      '.dc-open{transform:translateX(0);opacity:1;pointer-events:auto;}' +
      '#' +
      FRAME_ID +
      '{flex:1;width:100%;height:100%;border:0;background:#0b0b0f;}' +
      '#' +
      BTN_ID +
      '{position:fixed;right:20px;bottom:20px;z-index:2147483001;width:56px;height:56px;border-radius:999px;' +
      'border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;' +
      'background:' +
      brand +
      ';color:#fff;box-shadow:0 10px 28px rgba(0,0,0,.35);' +
      'transition:transform .15s ease,opacity .15s ease;}' +
      '#' +
      BTN_ID +
      ':hover{transform:scale(1.05);}' +
      '#' +
      BTN_ID +
      '.dc-hidden{opacity:0;pointer-events:none;transform:scale(.9);}' +
      '#' +
      PANEL_ID +
      ' .dc-close{position:absolute;top:10px;right:10px;z-index:2;width:32px;height:32px;border-radius:8px;' +
      'border:0;background:rgba(24,24,27,.85);color:#e4e4e7;cursor:pointer;font-size:18px;line-height:1;}' +
      '@media (max-width:720px){#' +
      PANEL_ID +
      '{width:100vw;}}';
    document.head.appendChild(style);
  }

  function chatIcon() {
    return (
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H10l-3.8 2.7c-.7.5-1.7 0-1.7-.8V6.5Z" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
      '</svg>'
    );
  }

  function setOpen(open) {
    var panel = document.getElementById(PANEL_ID);
    var btn = document.getElementById(BTN_ID);
    if (!panel || !btn) return;
    if (open) {
      panel.classList.add('dc-open');
      panel.setAttribute('aria-hidden', 'false');
      btn.classList.add('dc-hidden');
      btn.setAttribute('aria-expanded', 'true');
    } else {
      panel.classList.remove('dc-open');
      panel.setAttribute('aria-hidden', 'true');
      btn.classList.remove('dc-hidden');
      btn.setAttribute('aria-expanded', 'false');
    }
  }

  function mount() {
    if (document.getElementById(PANEL_ID)) return;
    ensureStyles();

    var panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Chat');
    panel.setAttribute('aria-hidden', 'true');

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'dc-close';
    close.setAttribute('aria-label', 'Close chat');
    close.innerHTML = '&times;';
    close.addEventListener('click', function () {
      setOpen(false);
    });

    var iframe = document.createElement('iframe');
    iframe.id = FRAME_ID;
    iframe.title = 'Chat';
    iframe.src =
      srcBase.replace(/\/$/, '') +
      '/widget/' +
      encodeURIComponent(publicId) +
      '/embed';
    iframe.setAttribute('allow', 'clipboard-write');

    panel.appendChild(close);
    panel.appendChild(iframe);
    document.body.appendChild(panel);

    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open chat');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', PANEL_ID);
    btn.innerHTML = chatIcon();
    btn.addEventListener('click', function () {
      setOpen(true);
    });
    document.body.appendChild(btn);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setOpen(false);
    });

    if (openByDefault) setOpen(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();

(() => {
  const HOST_ID = 'futurecontext-drawer-host';
  const origin = new URL(chrome.runtime.getURL('')).origin;
  const existing = (window as unknown as Record<string, unknown>).__fcDrawerToggle as (() => void) | undefined;
  if (existing && document.getElementById(HOST_ID)) {
    existing();
    return;
  }

  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  const CSS = `
    :host { all: initial; }
    .backdrop {
      position: fixed; inset: 0; z-index: 2147483640;
      background: rgba(9, 9, 11, 0.16);
      opacity: 0; visibility: hidden;
      transition: opacity .2s cubic-bezier(.23,1,.32,1), visibility 0s linear .2s;
    }
    .backdrop.open {
      opacity: 1; visibility: visible;
      transition: opacity .24s cubic-bezier(.23,1,.32,1), visibility 0s;
    }
    .panel {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 2147483641;
      width: min(440px, 100vw);
      background: #ffffff;
      box-shadow: -12px 0 40px rgba(9, 9, 11, 0.16), -1px 0 0 rgba(9, 9, 11, 0.08);
      transform: translateX(100%); visibility: hidden;
      transition: transform .18s cubic-bezier(.23,1,.32,1), visibility 0s linear .18s;
      overflow: hidden;
    }
    @media (prefers-color-scheme: dark) {
      .panel {
        background: #09090b;
        box-shadow: -12px 0 44px rgba(0, 0, 0, 0.55), -1px 0 0 rgba(255, 255, 255, 0.08);
      }
    }
    .panel.open {
      transform: none; visibility: visible;
      transition: transform .26s cubic-bezier(.23,1,.32,1), visibility 0s;
    }
    @media (prefers-reduced-motion: reduce) {
      .panel { transform: none; opacity: 0; transition: opacity .16s ease, visibility 0s linear .16s; }
      .panel.open { opacity: 1; transition: opacity .16s ease, visibility 0s; }
    }
    iframe {
      border: 0; display: block; width: 100%; height: 100%;
      background: transparent;
    }
  `;

  shadow.innerHTML = `<style>${CSS}</style><div class="backdrop"></div><aside class="panel" role="dialog" aria-label="Cue"><iframe allow="clipboard-write" src="${chrome.runtime.getURL('src/ui/popup/popup.html?mode=drawer')}"></iframe></aside>`;

  const backdrop = shadow.querySelector<HTMLElement>('.backdrop');
  const panel = shadow.querySelector<HTMLElement>('.panel');
  const iframe = shadow.querySelector<HTMLIFrameElement>('iframe');

  let isOpen = false;
  let frameLoaded = false;
  const notifyOpen = () => {
    if (!frameLoaded) return;
    try {
      iframe.contentWindow?.postMessage({ type: 'fc-drawer-open' }, origin);
    } catch {
      // Ignore transient navigation mismatch while iframe initializes.
    }
  };
  const setOpen = (next: boolean) => {
    isOpen = next;
    backdrop.classList.toggle('open', isOpen);
    panel.classList.toggle('open', isOpen);
    if (isOpen) {
      iframe.focus();
      notifyOpen();
    }
  };

  iframe.addEventListener('load', () => {
    frameLoaded = true;
    if (isOpen) {
      iframe.focus();
      notifyOpen();
    }
  });

  backdrop.addEventListener('click', () => setOpen(false));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      setOpen(false);
    }
  });
  window.addEventListener('message', (event) => {
    if (event.origin === origin && event.data?.type === 'fc-drawer-close') setOpen(false);
  });

  (window as unknown as Record<string, unknown>).__fcDrawerToggle = () => setOpen(!isOpen);
  document.documentElement.appendChild(host);
  requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
})();

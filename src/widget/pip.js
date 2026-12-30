// ==========================================
// FLOATING WIDGET — Document Picture-in-Picture
// A compact, media-art HUD that mirrors the focus/break timer in a window
// that floats above other apps. Driven entirely by the main page; this module
// owns the PiP window's DOM, styling and its 0.1s state sync.
// ==========================================
import { isPipSupported } from '../utils/runtime.js';
import { formatTime } from '../timer.js';

let pipWindow = null;
let pipT = (k) => k;        // translation fn, injected at open()
let pipHandlers = {};       // { onPrimary, onComplete, onClosed }

export function isWidgetOpen() {
  return !!pipWindow;
}

export function closeWidget() {
  if (pipWindow) pipWindow.close();
}

// snapshot: { mode, remaining, running, title, total }
export function updateWidget({ mode, remaining, running, title, total }) {
  if (!pipWindow) return;
  const $ = (id) => pipWindow.document.getElementById(id);
  const isBreak = mode === 'break';
  const isIdle = mode === 'idle' || remaining <= 0;
  const done = isIdle || !total ? 0 : Math.max(0, Math.min(1, (total - remaining) / total));

  pipWindow.document.body.className = isBreak ? 'is-break' : '';
  $('pip-fill').style.strokeDashoffset = String(1 - done);
  $('pip-clock').textContent = isIdle ? '--:--' : formatTime(remaining);
  $('pip-clock').classList.toggle('is-paused', !running);
  $('pip-task').textContent = isBreak ? pipT('restTitle') : title;
  // 끝난 뒤에는 원래 창으로 돌아가 다음 할 일을 고름
  $('pip-primary').textContent = pipT(isIdle ? 'tabHome' : running ? 'btnPause' : 'btnResume');
  $('pip-complete').hidden = isIdle;
  $('pip-complete').textContent = pipT(isBreak ? 'btnSkipRest' : 'btnComplete');
}

// opts: { t, onPrimary, onComplete, onClosed, onUnsupported, getSnapshot }
export async function openWidget(opts = {}) {
  if (!isPipSupported()) {
    opts.onUnsupported?.();
    return;
  }
  if (pipWindow) {
    pipWindow.focus();
    return;
  }

  pipT = opts.t || pipT;
  pipHandlers = {
    onPrimary: opts.onPrimary || (() => {}),
    onComplete: opts.onComplete || (() => {}),
    onClosed: opts.onClosed || (() => {})
  };

  try {
    pipWindow = await window.documentPictureInPicture.requestWindow({
      width: 280,
      height: 280
    });
  } catch (err) {
    console.error('Failed to open PiP window:', err);
    pipWindow = null;
    return;
  }

  const doc = pipWindow.document;

  // 글꼴과 색을 원래 창과 같게 하려고 스타일을 옮겨 담음
  [...document.styleSheets].forEach((styleSheet) => {
    try {
      const cssRules = [...styleSheet.cssRules].map((rule) => rule.cssText).join('');
      const style = document.createElement('style');
      style.textContent = cssRules;
      doc.head.appendChild(style);
    } catch (e) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.type = styleSheet.type;
      link.media = styleSheet.media;
      link.href = styleSheet.href;
      doc.head.appendChild(link);
    }
  });

  const style = doc.createElement('style');
  style.textContent = WIDGET_CSS;
  doc.head.appendChild(style);

  doc.body.innerHTML = WIDGET_HTML;

  doc.getElementById('pip-primary').onclick = () => pipHandlers.onPrimary();
  doc.getElementById('pip-complete').onclick = () => pipHandlers.onComplete();

  pipWindow.addEventListener('pagehide', () => {
    pipWindow = null;
    pipHandlers.onClosed();
  });

  if (typeof opts.getSnapshot === 'function') {
    updateWidget(opts.getSnapshot());
  }
}

const WIDGET_HTML = `
  <svg class="pip-shape" viewBox="0 0 800 760" aria-hidden="true">
    <polygon points="400,40 746,291 614,698 186,698 54,291" />
    <polygon id="pip-fill" points="400,40 746,291 614,698 186,698 54,291" pathLength="1" />
  </svg>
  <p class="pip-clock" id="pip-clock" role="timer">--:--</p>
  <p class="pip-task" id="pip-task"></p>
  <div class="pip-acts">
    <button class="link" type="button" id="pip-primary"></button>
    <button class="link" type="button" id="pip-complete"></button>
  </div>
`;

const WIDGET_CSS = `
  body { min-height: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; user-select: none;
    background: radial-gradient(90vmax 90vmax at 50% 40%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 72%), var(--bg); }
  body.is-break { --accent: var(--green); }
  .pip-shape { position: absolute; left: 50%; top: 45%; width: 84vmin; transform: translate(-50%, -50%); overflow: visible; }
  .pip-shape polygon { fill: none; stroke: var(--line); stroke-width: 2; vector-effect: non-scaling-stroke; }
  #pip-fill { stroke: var(--accent); stroke-dasharray: 1; stroke-dashoffset: 1; transition: stroke-dashoffset 1s linear; }
  .pip-clock { position: relative; font: 48px / 1.2 var(--font-pixel-en); letter-spacing: -0.06em; }
  .pip-clock.is-paused { color: var(--dim); }
  .pip-task { position: relative; max-width: 74%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font: 12px / 1.6 var(--font-pixel-ko-sm); min-height: 20px; }
  .pip-acts { position: absolute; bottom: 4px; display: flex; gap: 24px; font: 12px / 1.6 var(--font-pixel-ko-sm); }
`;

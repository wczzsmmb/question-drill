/**
 * 轻量提示音：用 WebAudio 合成，不加载音频文件。
 * 开关跟随设置里的「音效」（默认开），`SettingsProvider` 会把值同步进来。
 */
let enabled = true;
let ctx: AudioContext | null = null;

export function setSoundEnabled(next: boolean): void {
  enabled = next;
}

function audio(): AudioContext | null {
  if (!enabled || typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!ctx) ctx = new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone({
  freq,
  duration = 0.09,
  type = 'sine',
  gain = 0.05,
  delay = 0,
}: {
  freq: number;
  duration?: number;
  type?: OscillatorType;
  gain?: number;
  delay?: number;
}): void {
  const ac = audio();
  if (!ac) return;
  const start = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(amp);
  amp.connect(ac.destination);
  osc.start(start);
  osc.stop(start + duration + 0.03);
}

/** 点选项、翻页一类的轻触音 */
export function playTap(): void {
  tone({ freq: 640, duration: 0.055, type: 'triangle', gain: 0.03 });
}

/** 自评、切换开关的确认音 */
export function playConfirm(): void {
  tone({ freq: 720, duration: 0.07, gain: 0.045 });
  tone({ freq: 960, duration: 0.1, gain: 0.04, delay: 0.07 });
}

/** 交卷、完成练习的收尾音 */
export function playDone(): void {
  [660, 880, 1180].forEach((freq, index) => tone({ freq, duration: 0.16, gain: 0.05, delay: index * 0.11 }));
}

/** 全局点击音：覆盖所有按钮/链接/开关，避免逐个组件补调用 */
const CLICKABLE =
  'button, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [role="option"], [role="radio"], summary, label, input[type="checkbox"], input[type="radio"]';

let lastClickAt = 0;
let installed = false;

/** 语义音（自评、交卷）会顶替掉同一瞬间的通用点击音 */
function suppressClick(): void {
  lastClickAt = performance.now() + 160;
}

/**
 * 在 `document` 上装监听：点任何交互元素都出一声轻响。
 * 用 `click` 而不是 `pointerdown`，滑动手势不会误响。
 */
export function installClickSound(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener(
    'click',
    (event) => {
      if (!enabled) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const hit = target.closest(CLICKABLE);
      if (!hit) return;
      if (hit instanceof HTMLButtonElement && hit.disabled) return;
      if (hit.getAttribute('aria-disabled') === 'true') return;
      const now = performance.now();
      if (now < lastClickAt) return;
      lastClickAt = now + 55;
      playTap();
    },
    true,
  );
}

/** 播放一次确认音，并压掉同时触发的通用点击音 */
export function confirmToneSuppressed(): void {
  suppressClick();
  playConfirm();
}

/** 播放收尾音，并压掉同时触发的通用点击音 */
export function doneToneSuppressed(): void {
  suppressClick();
  playDone();
}

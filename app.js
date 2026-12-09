import { InkPainter } from './ink-painter.js';
import { Inkstone } from './inkstone.js';
import { TactileAudio } from './tactile-audio.js';
import { BrushCursor } from './brush-cursor.js';

const $ = selector => document.querySelector(selector);
const audio = new TactileAudio();
const cursor = new BrushCursor($('#paper'));
let toastTimer, lastToast = '', lastToastAt = 0;
let brush = 'round', size = 45, sound = false, focused = false, hasPainted = false;
let painterState = { load: 0, strokeCount: 0, canUndo: false, canRedo: false };
let stoneState = { water: 0, pigment: 0, concentration: 0, ready: false, mode: 'grind' };
const tone = n => n < .08 ? '맑은 물' : n < .28 ? '담묵' : n < .58 ? '중묵' : n < .82 ? '농묵' : '짙은 농묵';

function toast(message) {
  if (message === lastToast && Date.now() - lastToastAt < 7000) return;
  lastToast = message; lastToastAt = Date.now();
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3100);
}

function updateHint() {
  let stage = 'water';
  let message = '연적을 눌러 벼루에 물을 놓으세요.';
  if (stoneState.water > 0) {
    stage = 'grind';
    message = '벼루 위를 누른 채 천천히 먹을 갈아 보세요.';
  }
  if (stoneState.ready) {
    stage = 'dip';
    message = stoneState.concentration < .35 ? '먹을 더 갈면 짙어집니다. 붓으로 묻혀 볼 수도 있어요.' : '붓을 눌러 준비한 먹을 묻혀 보세요.';
  }
  if (painterState.load > .01) {
    stage = 'paint';
    message = painterState.strokeCount ? '붓이 마르면 다시 먹을 묻혀 주세요.' : '한지 위를 누른 채 붓을 움직여 보세요.';
  }
  if (painterState.strokeCount && painterState.load <= .01 && stoneState.ready) {
    stage = 'reload';
    message = '붓이 말랐습니다. 붓을 눌러 다시 적셔 주세요.';
  }
  document.body.dataset.stage = stage;
  if ($('#ritual-hint').textContent !== message) $('#ritual-hint').textContent = message;
}

function updatePainter(state) {
  painterState = state;
  if (state.isPainting || state.strokeCount > 0) hasPainted = true;
  const instruction = $('#instruction-slip');
  if (instruction) instruction.hidden = hasPainted;
  $('#load-meter').style.width = `${Math.min(100, Math.max(0, state.load * 100))}%`;
  $('#load-text').textContent = state.load < .01 ? '비어 있음' : state.load < .2 ? '마른 붓' : state.load < .55 ? '먹이 줄어드는 중' : '촉촉한 붓';
  $('#undo-button').disabled = !state.canUndo;
  $('#redo-button').disabled = !state.canRedo;
  $('#stroke-count').textContent = state.strokeCount ? `${state.strokeCount}획` : '그린 획 없음';
  document.documentElement.style.setProperty('--brush-load', state.load.toFixed(3));
  cursor.setLoad(state.load);
  updateHint();
}

const painter = new InkPainter($('#paper'), {
  onState: updatePainter,
  onNeedInk: () => toast(stoneState.ready ? '붓을 눌러 먹을 다시 묻혀 주세요.' : '연적으로 물을 놓고, 벼루에서 먹을 갈아 주세요.'),
  onActivity: activity => audio.brush(activity),
  onCursor: state => cursor.update(state),
});

const stone = new Inkstone($('#inkstone'), {
  onChange(state) {
    stoneState = state;
    $('#density-meter').style.width = `${state.concentration * 100}%`;
    $('#density-text').textContent = state.water ? tone(state.concentration) : '준비 전';
    $('#ink-tone').textContent = state.water ? tone(state.concentration) : '먹을 기다리는 중';
    $('#stone-label').textContent = state.water ? tone(state.concentration) : '마른 벼루';
    $('#dip-button').disabled = !state.ready;
    $('#grind-mode').classList.toggle('active', state.mode === 'grind');
    $('#grind-mode').setAttribute('aria-pressed', String(state.mode === 'grind'));
    updateHint();
  },
  onLoadInk(ink) {
    painter.loadInk(ink);
    audio.dip();
    const button = $('#dip-button');
    button.classList.remove('dip-animation');
    void button.offsetWidth;
    button.classList.add('dip-animation');
  },
  onGrinding(movement) {
    audio.grind(movement);
    $('#grind-mode').classList.toggle('held', movement.active);
  },
  onHint: toast,
});
painter.setBrush(brush, size);
if (painter.setCanvasRotation) painter.setCanvasRotation(-.6);

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}
const materials = [
  loadImage('./assets/inkstone.webp').then(image => stone.setStoneImage(image)),
  loadImage('./assets/inkstick.webp').then(image => stone.setInkstickImage(image)),
  loadImage('./assets/hanji-fine.webp').then(image => painter.setPaperTexture(image)),
  loadImage('./assets/desk-wood.webp'),
  loadImage('./assets/brush.webp'),
  ...Array.from(document.images, image => image.decode().catch(() => {})),
  document.fonts.ready,
];
Promise.allSettled(materials).then(() => {
  document.body.classList.remove('preparing');
  document.body.setAttribute('aria-busy', 'false');
});
$('.ink-station').append($('#toast'));
$('#toast').classList.add('instruction-slip');

document.addEventListener('pointerdown', () => { if (sound) audio.unlock(); }, { passive: true });
$('#water-button').addEventListener('click', () => {
  stone.addWater();
  audio.drop();
  const button = $('#water-button');
  button.classList.remove('drop-animation');
  void button.offsetWidth;
  button.classList.add('drop-animation');
});
$('#grind-mode').addEventListener('click', () => {
  stone.setMode('grind');
  if (stoneState.water) $('#ritual-hint').textContent = '벼루 위를 누른 채 천천히 먹을 갈아 보세요.';
});
$('#dip-button').addEventListener('click', () => { stone.setMode('brush'); stone.dip(); });
$('#reset-stone').addEventListener('click', () => { stone.reset(); toast('벼루를 비웠습니다.'); });

document.querySelectorAll('[data-brush]').forEach(button => button.addEventListener('click', () => {
  brush = button.dataset.brush;
  document.querySelectorAll('[data-brush]').forEach(item => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  painter.setBrush(brush, size);
  cursor.setKind(brush);
}));
$('#brush-size').addEventListener('input', event => {
  size = Number(event.target.value);
  $('#size-output').value = String(size);
  painter.setBrush(brush, size);
});
$('#paper-select').addEventListener('change', event => {
  painter.setPaper(event.target.value);
  $('#paper-label').textContent = event.target.value === 'hanji' ? '한지' : '화선지';
  $('#paper-description').textContent = event.target.value === 'hanji' ? '먹이 스며드는 종이' : '선의 모양이 또렷한 종이';
});
$('#undo-button').addEventListener('click', () => painter.undo());
$('#redo-button').addEventListener('click', () => painter.redo());
$('#new-paper').addEventListener('click', () => { painter.clear(); toast('새 종이를 펼쳤습니다. 되돌리기로 이전 그림을 복원할 수 있습니다.'); });

$('#sound-button').addEventListener('click', async () => {
  sound = !sound;
  audio.setMuted(!sound);
  if (sound) await audio.unlock();
  $('#sound-button').setAttribute('aria-pressed', String(sound));
  $('#sound-button').setAttribute('aria-label', sound ? '소리 끄기' : '소리 켜기');
  $('#sound-button').title = sound ? '소리 끄기' : '소리 켜기';
  $('#sound-button use').setAttribute('href', sound ? '#i-sound' : '#i-mute');
  toast(sound ? '먹과 종이의 소리를 켰습니다.' : '소리를 껐습니다.');
});
function setFocus(value) {
  focused = value;
  document.body.classList.toggle('focus-mode', value);
  $('#exit-focus').hidden = !value;
  $('#focus-button').setAttribute('aria-pressed', String(value));
}
function setTray(open) {
  const tray = $('#tool-tray'), toggle = $('#tool-tray-toggle');
  if (!tray || !toggle) return;
  tray.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? '작업 도구 메뉴 닫기' : '작업 도구 메뉴 열기');
  document.body.classList.toggle('tray-open', open);
}
$('#tool-tray-toggle')?.addEventListener('click', () => setTray($('#tool-tray').hidden));
document.addEventListener('pointerdown', event => {
  const tray = $('#tool-tray');
  if (!tray.hidden && !tray.contains(event.target) && !$('#tool-tray-toggle').contains(event.target) && !event.target.closest('dialog')) setTray(false);
});
$('#focus-button').addEventListener('click', () => setFocus(!focused));
$('#exit-focus').addEventListener('click', () => setFocus(false));
$('#help-button').addEventListener('click', () => $('#help-dialog').showModal());
$('#seal-button').addEventListener('click', () => { $('#seal-dialog').showModal(); $('#seal-text').focus(); });
$('#seal-close').addEventListener('click', () => $('#seal-dialog').close());
$('#seal-text').addEventListener('input', event => { $('#seal-preview').textContent = event.target.value.trim() || '印'; });
$('#seal-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = $('#seal-text').value.trim().slice(0, 4);
  if (!text) return;
  painter.addSeal(text);
  $('#seal-dialog').close();
});

$('#save-button').addEventListener('click', async () => {
  const button = $('#save-button');
  button.classList.add('busy');
  try {
    await document.fonts.ready;
    const blob = await painter.exportBlob();
    if (!blob) throw new Error('empty_export');
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    anchor.href = url;
    anchor.download = `먹-${date}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('한지와 낙관을 담아 PNG로 저장했습니다.');
  } catch {
    toast('이미지 저장을 완료하지 못했습니다. 다시 눌러 주세요.');
  } finally {
    button.classList.remove('busy');
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { setFocus(false); setTray(false); return; }
  if (/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) || document.querySelector('dialog[open]')) return;
  if (event.key.toLowerCase() === 'e' && !event.ctrlKey && !event.metaKey) { setTray($('#tool-tray').hidden); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    event.shiftKey ? painter.redo() : painter.undo();
  }
  if (event.key === '[' || event.key === ']') {
    event.preventDefault();
    size = Math.min(70, Math.max(8, size + (event.key === ']' ? 3 : -3)));
    $('#brush-size').value = size;
    $('#size-output').value = size;
    painter.setBrush(brush, size);
  }
});
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
}));
window.addEventListener('pagehide', () => { audio.destroy(); cursor.hide(); });
updatePainter(painter.getState());

import { InkPainter } from './ink-painter.js?v=1.2.0';
import { Inkstone } from './inkstone.js?v=1.2.0';
import { TactileAudio } from './tactile-audio.js?v=1.2.0';
import { BrushCursor } from './brush-cursor.js?v=1.2.0';
import { WATER_DROP } from './ink-state.js?v=1.2.0';
import { BrushRitual } from './brush-ritual.js?v=1.2.0';

const $ = selector => document.querySelector(selector);
const audio = new TactileAudio();
const cursor = new BrushCursor($('#paper'));
let toastTimer, lastToast = '', lastToastAt = 0;
let brush = 'round', size = 45, sound = false, focused = false, hasPainted = false;
let painterState = { load: 0, strokeCount: 0, canUndo: false, canRedo: false };
let stoneState = { water: 0, pigment: 0, concentration: 0, ready: false, mode: 'grind' };
let brushRitual = null, brushStain = 0, brushWettedHeight = 0, brushDisplayScale = 1;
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
  let message = '짧게 눌러 한 방울. 길게 눌러 물을 더 놓으세요.';
  if (stoneState.water > 0) {
    stage = 'grind';
    message = '벼루의 젖은 부분을 누른 채 천천히 먹을 갈아 보세요.';
  }
  if (stoneState.ready) {
    stage = 'dip';
    message = stoneState.concentration < .35 ? '먹을 더 갈면 짙어집니다. 붓을 눌러 적셔 보세요.' : '붓을 길게 눌러 속까지 먹을 머금게 하세요.';
  }
  if (painterState.load > .01) {
    stage = 'paint';
    message = painterState.strokeCount ? '붓이 마르면 다시 먹을 묻혀 주세요.' : (painterState.saturation < .38 ? '끝이 적셔졌습니다. 더 담그면 오래 쓸 수 있어요.' : '한지 위를 누른 채 붓을 움직여 보세요.');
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
  $('#load-text').textContent = state.load < .01 ? '비어 있음' : state.tipWetness < .12 ? '마른 붓' : state.tipWetness < .48 ? '붓끝이 마르는 중' : state.saturation < .38 ? '붓끝이 젖은 상태' : '속까지 적신 붓';
  $('#undo-button').disabled = !state.canUndo;
  $('#redo-button').disabled = !state.canRedo;
  $('#stroke-count').textContent = state.strokeCount ? `${state.strokeCount}획` : '그린 획 없음';
  document.documentElement.style.setProperty('--brush-load', state.load.toFixed(3));
  const paper = $('#paper');
  paper.dataset.brushFill = (state.saturation || 0).toFixed(5);
  paper.dataset.brushWater = (state.reservoirWater || 0).toFixed(7);
  paper.dataset.brushPigment = (state.reservoirPigment || 0).toFixed(7);
  paper.dataset.tipWetness = (state.tipWetness || 0).toFixed(5);
  paper.dataset.brushConcentration = (state.concentration || 0).toFixed(5);
  brushStain = Math.max(brushStain, Math.min(1, (state.concentration || 0) * 1.7) * Math.min(1, (state.saturation || 0) * 3));
  brushWettedHeight = Math.max(brushWettedHeight, state.bellySaturation || 0);
  document.documentElement.style.setProperty('--brush-stain', brushStain.toFixed(3));
  document.documentElement.style.setProperty('--brush-ink-front', `${(87 - Math.sqrt(brushWettedHeight) * 15).toFixed(2)}%`);
  cursor.setLoad(state.load);
  updateHint();
}

const painter = new InkPainter($('#paper'), {
  onState: updatePainter,
  onNeedInk: () => toast(stoneState.ready ? '붓을 눌러 먹을 다시 묻혀 주세요.' : '연적으로 물을 놓고, 벼루에서 먹을 갈아 주세요.'),
  onActivity: activity => audio.brush(activity),
  onCursor: state => { if (!brushRitual?.active) cursor.update({ ...state, visualScale: brushDisplayScale }); },
});

const stone = new Inkstone($('#inkstone'), {
  onChange(state) {
    stoneState = state;
    const surface = $('#inkstone');
    surface.dataset.waterVolume = state.water.toFixed(5);
    surface.dataset.pigmentMass = state.pigment.toFixed(5);
    surface.dataset.concentration = state.concentration.toFixed(5);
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
  },
  onBrushContact: event => brushRitual?.handleContact(event),
  onGrinding(movement) {
    audio.grind(movement);
    $('#grind-mode').classList.toggle('held', movement.active);
  },
  onHint: toast,
});
painter.setBrush(brush, size);
if (painter.setCanvasRotation) painter.setCanvasRotation(-.6);
brushRitual = new BrushRitual({
  stone, painter, cursor, button: $('#dip-button'),
  onContact: () => audio.dip(),
  onComplete: () => updatePainter(painter.getState()),
});
// The same material image retains the bristles' ink stain while resting.
const dockBrush = $('#dip-button .brush-object');
const dockInk = dockBrush.cloneNode(false);
dockInk.classList.add('brush-inked');
dockInk.setAttribute('aria-hidden', 'true');
$('#dip-button').append(dockInk);
function alignDockInk() {
  brushDisplayScale = Math.max(.6, Math.min(1.2, dockBrush.clientHeight / 288));
  dockInk.style.width = `${dockBrush.clientWidth}px`;
  dockInk.style.height = `${dockBrush.clientHeight}px`;
  dockInk.style.marginLeft = `${-dockBrush.clientWidth / 2}px`;
}
alignDockInk();
window.addEventListener('resize', alignDockInk, { passive: true });
document.addEventListener('pointerdown', event => {
  if (!brushRitual.active) return;
  if (event.target === $('#paper') || event.target.closest('#grind-mode, #reset-stone, #help-button, #seal-button')) brushRitual.cancel();
}, { capture: true });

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
  alignDockInk();
  document.body.classList.remove('preparing');
  document.body.setAttribute('aria-busy', 'false');
});
$('.ink-station').append($('#toast'));
$('#toast').classList.add('instruction-slip');

document.addEventListener('pointerdown', () => { if (sound) audio.unlock(); }, { passive: true });
// An actual dose is added for every drop. A held dropper adds a succession of
// smaller drops; release, cancellation and backgrounding always close it.
const waterButton = $('#water-button');
let pourTimer = 0, pourPointer = null, pouring = false, lastPourAt = -Infinity;
function pourDrop(amount = WATER_DROP) {
  const before = stone.getState().water;
  const after = stone.addWater(amount);
  if (after.water > before) {
    audio.drop();
    lastPourAt = performance.now();
  }
  return after.water < .995;
}
function stopPour() {
  clearTimeout(pourTimer);
  pourTimer = 0;
  pouring = false;
  const pointer = pourPointer;
  pourPointer = null;
  waterButton.classList.remove('pouring');
  if (pointer !== null && waterButton.hasPointerCapture?.(pointer)) waterButton.releasePointerCapture(pointer);
}
function beginPour() {
  if (pouring) return;
  pouring = true;
  waterButton.classList.add('pouring');
  if (!pourDrop()) { stopPour(); return; }
  const trickle = () => {
    if (!pouring) return;
    if (!pourDrop(WATER_DROP * .5)) { stopPour(); return; }
    pourTimer = setTimeout(trickle, 145);
  };
  pourTimer = setTimeout(trickle, 330);
}
waterButton.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pouring) return;
  event.preventDefault();
  waterButton.focus({ preventScroll: true });
  pourPointer = event.pointerId;
  waterButton.setPointerCapture?.(event.pointerId);
  beginPour();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  waterButton.addEventListener(type, event => {
    if (event.pointerId === pourPointer) stopPour();
  });
}
waterButton.addEventListener('keydown', event => {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat) beginPour();
});
waterButton.addEventListener('keyup', event => {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  stopPour();
});
// Assistive technology may activate a button without pointer or key events.
waterButton.addEventListener('click', event => {
  if (event.detail === 0 && !pouring && performance.now() - lastPourAt > 400) pourDrop();
});
waterButton.addEventListener('blur', stopPour);
window.addEventListener('blur', stopPour);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopPour(); });
$('#grind-mode').addEventListener('click', () => {
  stone.setMode('grind');
  if (stoneState.water) $('#ritual-hint').textContent = '벼루의 젖은 부분을 누른 채 천천히 먹을 갈아 보세요.';
});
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
window.addEventListener('pagehide', () => { stopPour(); brushRitual.cancel(); audio.destroy(); cursor.hide(); });
updatePainter(painter.getState());

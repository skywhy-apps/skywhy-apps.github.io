import { AppError, download, expiring, fromLink, lastDay, load, NEW_KEY, passLink, savedBytes, signedIn, signIn, signOut } from './api.js';
import { encode } from './qr.js';
import { cmp } from './parts.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const GOT = 'myapps-got'; // какие версии уже скачаны в этом браузере
const got = () => { try { return JSON.parse(localStorage.getItem(GOT)) || {}; } catch { return {}; } };
const ICONS = {
  image: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 17 5-5 4 4 2.500-2.500L20 18"/><circle cx="15.500" cy="9.500" r="1.300"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', down: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
};
const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const size = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(b / 1e3))} КБ`);
const date = (iso) => { const d = new Date(iso); return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }).replace(' г.', ''); };
let apps = []; let loadedAt = 0;
/** Android не даёт странице узнать, что установлено. Известно только то, что скачано в этом браузере */
const isApk = (a) => a.platform === 'Android';
const isOlder = (a, v) => isApk(a) && cmp(got()[a.id], v.version) > 0;
const verBox = (a, v) => `<section class="note ver"><p class="ver-num">${esc(v.version)}</p><p class="ver-date">от ${date(v.released_at)}</p>
    <p class="muted">${isOlder(a, v) ? `Ты уже скачал ${esc(got()[a.id])}. Эту поверх неё не поставить` : `Сайт не видит, что стоит на телефоне. Сначала сверь номер: ${esc(a.where || 'зажми значок приложения и открой «О приложении»')}. Если там ${esc(v.version)} или больше, скачивать не надо: старая версия поверх новой не встанет`}</p></section>`;

function card(a) {
  const [v, ...old] = a.versions; const file = v?.file_path; const fresh = isFresh(a); const older = file && isOlder(a, v);
  const list = (items) => `<ul class="news">${items.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
  const news = v ? `<section class="fresh"><h3>Что нового</h3>${list(v.notes)}</section>` : '';
  return `<li class="panel app" data-id="${esc(a.id)}">
    <div class="app-head">${a.icon ? `<img class="tile" src="${esc(a.icon)}" alt="">` : `<div class="tile">${svg('image')}</div>`}<div>
      <div class="app-name"><h2>${esc(a.name)}</h2>${older ? '<span class="tag">У тебя новее</span>' : fresh ? '<span class="tag">Новая</span>' : ''}</div>
      <p class="muted">${esc(a.platform)}${v && !(file && isApk(a)) ? ` · ${file ? `${esc(v.version)} · ` : 'изменён '}${date(v.released_at)}` : ''}</p></div></div>
    <p class="tagline">${esc(a.tagline)}</p>
    ${file && isApk(a) ? verBox(a, v) : ''}
    ${file ? news : ''}
    <div class="app-foot">
      ${file && !older ? `<button class="btn btn-main ${fresh ? 'btn-primary' : ''}" data-get="${esc(v.version)}">Скачать · ${size(v.size)}</button>` : ''}
      ${a.url ? `<a class="btn btn-main" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Открыть</a>` : ''}
      ${file && old.length ? '<button class="link" data-old>Прошлые версии</button>' : ''}
      ${file && a.help?.length ? '<button class="link" data-help>Не ставится?</button>' : ''}
      <div class="state" role="status" hidden></div>
    </div>
    <details class="more"><summary>О приложении</summary><div class="about"><p>${esc(a.about)}</p>${list(a.points)}${file ? '' : news}</div></details></li>`;
}

/** «4,2 из 9,1 МБ» */
const of = (n, all) => (all >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} из ${size(all)}` : `${Math.round(n / 1e3)} из ${size(all)}`);
/** Сверху то, что пригодится на этом устройстве и ещё не скачано, дальше обычный порядок */
const ALIEN = /Android/i.test(navigator.userAgent) ? 'Windows' : 'Android';
const isFresh = (a) => a.platform !== ALIEN && !!a.versions[0]?.file_path && cmp(a.versions[0].version, got()[a.id]) > 0;
const inOrder = (list) => [...list.filter(isFresh), ...list.filter((a) => !isFresh(a))];
function sum() {
  const n = apps.filter(isFresh).length; const form = new Intl.PluralRules('ru').select(n);
  $('#sum').textContent = !apps.length ? '' : n ? `${n} ${{ one: 'новая версия', few: 'новые версии' }[form] || 'новых версий'}` : 'Всё скачано, новых версий нет';
}
const isLast = (a, v) => v === a.versions[0];
/** Недокачанный файл: главная кнопка зовёт продолжить, а не начинать заново */
function unfinished(a, v, n, why = '') {
  const li = $(`[data-id="${a.id}"]`); const s = $('.state', li); s.hidden = false; s.className = `state${why ? ' bad' : ''}`;
  s.textContent = `${why ? `${why}. ` : ''}${isLast(a, v) ? '' : `Версия ${v.version}. `}Скачано ${of(n, v.size)}, это сохранено`;
  if (isLast(a, v)) $('.btn-main', li).textContent = 'Продолжить';
  else s.insertAdjacentHTML('beforeend', `<button class="btn" data-get="${esc(v.version)}">Продолжить</button>`);
}
async function get(a, version) {
  const li = $(`[data-id="${a.id}"]`); const s = $('.state', li); const btn = $('.btn-main', li); const v = a.versions.find((x) => x.version === version);
  if (btn.disabled) return;
  btn.disabled = true; s.hidden = false; s.className = 'state'; s.innerHTML = '<span aria-live="off"></span><div class="bar"><i></i></div>';
  s.scrollIntoView({ block: 'nearest' });
  const line = $('span', s); let again = '';
  const awake = await navigator.wakeLock?.request('screen').catch(() => null); // погасший экран останавливает скачивание
  try {
    const blob = await download(v, {
      bytes: (n) => { line.textContent = `${again || (isLast(a, v) ? 'Скачано' : `Версия ${version}: скачано`)} ${of(n, v.size)}`; $('i', s)?.style.setProperty('--p', Math.min(1, n / v.size)); if (n) again = ''; },
      retry: (n) => { again = `Связь прервалась, попытка ${n} из 5. Скачано`; line.textContent = line.textContent.replace(/^.*скачано/i, again); },
      check: () => { s.textContent = 'Сверяю контрольную сумму'; },
    });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: v.file_name });
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    s.textContent = a.help?.length ? `Версия ${version} проверена. ${isLast(a, v) ? 'Открой её из «Загрузок» и поставь поверх старой' : 'Поверх более новой она не встанет'}` : `Версия ${version} проверена. Файл в «Загрузках»`; s.classList.add('ok');
    if (isLast(a, v)) { localStorage.setItem(GOT, JSON.stringify({ ...got(), [a.id]: version })); $('.tag', li)?.remove(); sum(); btn.classList.remove('btn-primary'); btn.textContent = `Скачать · ${size(v.size)}`; }
  } catch (e) {
    if (e.auth) { signOut(); return toLogin(e.message); }
    const n = await savedBytes(v); if (n) unfinished(a, v, n, say(e)); else { s.textContent = say(e); s.classList.add('bad'); }
  } finally { btn.disabled = false; awake?.release().catch(() => {}); }
}

function openSheet(title, html, a) {
  const d = $('#sheet');
  d.innerHTML = `<div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button class="btn btn-icon btn-quiet" data-close aria-label="Закрыть">${svg('close')}</button></div>${html}`;
  d.onclick = (e) => { const v = e.target.closest('[data-v]'); if (v || e.target === d || e.target.closest('[data-close]')) d.close(); if (v) get(a, v.dataset.v); };
  d.showModal();
}
const openHelp = (a) => openSheet('Не ставится?', `<ol class="steps">${a.help.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`, a);
function openOld(a) {
  openSheet(`${a.name}: прошлые версии`, `${a.old_note ? `<div class="note"><p>${esc(a.old_note)}</p></div>` : ''}
    <ul class="vers">${a.versions.slice(1).map((v) => `<li><div><b>${esc(v.version)}</b><p>${esc(v.notes[0])}</p><p class="muted">${date(v.released_at)} · ${size(v.size)}</p></div>
      ${isOlder(a, v) ? '<span class="tag">У тебя новее</span>' : `<button class="btn btn-icon" data-v="${esc(v.version)}" aria-label="Скачать ${esc(v.version)}" title="Скачать ${esc(v.version)}">${svg('down')}</button>`}</li>`).join('')}</ul>`, a);
}

/** QR со ссылкой для входа: тёмное на белом, иначе камеры его не читают */
function openPhone() {
  const { data, size: n } = encode(passLink(), { ecc: 'L', border: 3 });
  const d = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  openSheet('Вход с телефона', `<p class="muted">Открой камеру телефона и наведи на код. Ключ вводить не надо</p>
    <div class="qr"><svg viewBox="0 0 ${n} ${n}" role="img" aria-label="QR-код для входа" shape-rendering="crispEdges"><path d="${d}"/></svg></div>
    <p class="muted">Никому его не показывай и не присылай снимок: по этому коду откроется сайт</p>`);
}

const say = (e) => { if (e instanceof AppError) return e.message; console.error(e); return 'Что-то пошло не так. Обнови страницу'; };
function toLogin(text = '') {
  $('#sheet').close(); apps = []; $('#apps').textContent = ''; $('#list').hidden = true; $('#login').hidden = false;
  const er = $('.error'); er.textContent = text; er.hidden = !text;
  const until = $('#login form').until; if (!until.value) until.value = lastDay();
}
/** Напоминание за две недели. Прежний ключ работает, пока новый не введён */
function remind() {
  const x = expiring(); const box = $('#remind'); box.hidden = !x; if (!x) return;
  const left = x.days < 0 ? 'Срок ключа вышел' : x.days === 0 ? 'Ключ действует последний день' : `Ключ действует до ${date(`${x.until}T12:00`)}, ${new Intl.PluralRules('ru').select(x.days) === 'one' ? 'остался' : 'осталось'} ${x.days} ${{ one: 'день', few: 'дня', many: 'дней' }[new Intl.PluralRules('ru').select(x.days)]}`;
  box.innerHTML = `<div><b>${left}</b><p class="muted">Сделай новый и введи его здесь, иначе сайт перестанет открываться</p></div>
    <div class="remind-foot"><a class="btn" href="${esc(NEW_KEY)}" target="_blank" rel="noopener noreferrer">Сделать новый</a><button class="btn btn-quiet">Ввести новый</button></div>`;
  $('button', box).onclick = () => toLogin();
}
async function toList(ready) {
  $('#login').hidden = true; $('#list').hidden = false;
  remind(); const b = $('#blank'); b.innerHTML = '<p class="muted">Загружаю</p>';
  try { apps = inOrder(ready || await load()); loadedAt = Date.now(); sum(); b.innerHTML = apps.length ? '' : '<p class="muted">Приложений пока нет</p>'; $('#apps').innerHTML = apps.map(card).join('');
    for (const a of apps) { const v = a.versions[0]; const n = v?.parts ? await savedBytes(v) : 0; if (n && !isOlder(a, v)) unfinished(a, v, n); } }
  catch (e) { if (e.auth) { signOut(); return toLogin(e.message); } b.innerHTML = `<p class="error">${esc(say(e))}</p><button class="btn">Повторить</button>`; $('button', b).onclick = () => toList(); }
}

$('#apps').addEventListener('click', (e) => {
  const a = apps.find((x) => x.id === e.target.closest('.app')?.dataset.id); const b = e.target.closest('button'); if (!a || !b) return;
  if (b.dataset.get) get(a, b.dataset.get);
  if ('old' in b.dataset) openOld(a);
  if ('help' in b.dataset) openHelp(a);
});
$('#phone').onclick = openPhone;
$('#out').onclick = () => { signOut(); toLogin(); };
$('#login form').onsubmit = async (e) => {
  e.preventDefault(); const f = e.target; const btn = $('button', f); btn.disabled = true; $('.error').hidden = true;
  try { const ready = await signIn(f.key.value.trim(), f.until.value); f.reset(); await toList(ready); }
  catch (x) { toLogin(say(x)); } finally { btn.disabled = false; }
};
$('[data-new]').href = NEW_KEY;
// Вернулся на открытую страницу: список обновляется сам, если ничего не качается и окно закрыто
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !signedIn() || $('#list').hidden || Date.now() - loadedAt < 60000 || $('#sheet').open || $('.btn-main:disabled')) return;
  toList();
});
/** Пришли по QR: ключ сразу убираем из адреса и входим. Не подошёл — прежний вход остаётся */
async function start() {
  const link = fromLink(location.hash);
  if (!link) return signedIn() ? toList() : toLogin();
  history.replaceState(null, '', location.pathname);
  $('#list').hidden = false; $('#blank').innerHTML = '<p class="muted">Вхожу</p>';
  try { await toList(await signIn(link.key, link.until)); } catch (e) { if (signedIn()) toList(); else toLogin(say(e)); }
}
addEventListener('hashchange', () => { if (fromLink(location.hash)) start(); });
start();

// Вход по ключу GitHub и закрытые данные без сторонних библиотек. Ключ хранится только в этом браузере и уходит только в api.github.com.
import { REPO } from './config.js';
import { assemble, partSize, TIMING } from './parts.js';

const API = 'https://api.github.com';
const KEY = 'myapps-key';
const UNTIL = 'myapps-until'; // последний день ключа: сам GitHub странице его не сообщает
const MAX_DAYS = 366; const WARN_DAYS = 14;
const key = () => localStorage.getItem(KEY);
export const signedIn = () => !!key();
export const signOut = () => { localStorage.removeItem(KEY); localStorage.removeItem(UNTIL); saved.clear(); };
/** Готовая форма GitHub: право «только чтение» и срок уже выбраны, хранилище отмечает человек */
const two = (n) => String(n).padStart(2, '0'); const isoDay = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** Имя с датой и временем: GitHub не даёт создать второй ключ с тем же именем */
const keyName = (d = new Date()) => `Мои приложения ${two(d.getDate())}.${two(d.getMonth() + 1)} ${two(d.getHours())}-${two(d.getMinutes())}`;
/** Дата, которую форма GitHub ставит сама */
export const lastDay = () => { const d = new Date(); d.setDate(d.getDate() + MAX_DAYS); return isoDay(d); };
export const NEW_KEY = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent(keyName())}&target_name=${REPO.split('/')[0]}&expires_in=${MAX_DAYS}&contents=read`;
/** Сколько полных дней до даты вида 2027-01-31: 0 — сегодня, NaN — не дата */
const daysTo = (iso) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso ?? ''); const n = new Date(); return m ? Math.round((Date.UTC(m[1], m[2] - 1, m[3]) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5) : NaN; };
/** Последние две недели ключа: { days, until }, раньше — null */
export function expiring() { const until = localStorage.getItem(UNTIL); const days = daysTo(until); return days <= WARN_DAYS ? { days, until } : null; }

/** Вход на другом устройстве: ключ стоит после #, эту часть адреса браузер на сервер не отправляет */
export const passLink = () => `${location.origin}${location.pathname}#k=${key()}&d=${localStorage.getItem(UNTIL) || ''}`;
export function fromLink(hash) { const p = new URLSearchParams(String(hash).replace(/^#/, '')); return p.get('k') ? { key: p.get('k'), until: p.get('d') || '' } : null; }

/** Ошибка с текстом для человека; auth — нужен ключ, retry — стоит повторить самим */
export class AppError extends Error { constructor(text, auth = false, retry = false) { super(text); this.auth = auth; this.retry = retry; } }

/** Скачанные куски переживают закрытие вкладки. Если браузер не даёт места, держим их в памяти */
const BOX = 'myapps-parts'; const mem = new Map(); const at = (sum) => `https://parts.invalid/${sum}`;
const box = async (fn) => { try { return await fn(await caches.open(BOX)); } catch { return undefined; } };
const saved = {
  get: async (sum) => mem.get(sum) ?? box(async (c) => (await c.match(at(sum)))?.arrayBuffer()),
  put: async (sum, b) => { if (!(await box(async (c) => { await c.put(at(sum), new Response(b)); return true; }))) mem.set(sum, b); },
  keys: async () => new Set([...mem.keys(), ...((await box(async (c) => (await c.keys()).map((r) => r.url.split('/').pop()))) || [])]),
  drop: async (sums) => { for (const s of sums) mem.delete(s); await box((c) => Promise.all(sums.map((s) => c.delete(at(s))))); },
  clear: () => { mem.clear(); globalThis.caches?.delete(BOX).catch(() => {}); },
};

/** Запрос целиком. Сеть может пропасть посреди файла, поэтому ждём не весь ответ, а каждую порцию */
async function http(path, token, onPart) {
  const stop = new AbortController(); let t;
  const alive = () => { clearTimeout(t); t = setTimeout(() => stop.abort(), TIMING.stall); };
  try {
    alive();
    const r = await fetch(`${API}/repos/${REPO}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store', credentials: 'omit', signal: stop.signal });
    const parts = []; let got = 0;
    if (r.body) for (let rd = r.body.getReader(), x; alive(), !(x = await rd.read()).done;) { parts.push(x.value); got += x.value.length; if (r.ok) onPart?.(got); }
    return { ok: r.ok, status: r.status, busy: r.headers.get('x-ratelimit-remaining') === '0' || r.headers.has('retry-after'), body: new Blob(parts) };
  } catch {
    throw navigator.onLine === false ? new AppError('Нет интернета') : new AppError('Связь с GitHub прервалась', false, true);
  } finally { clearTimeout(t); }
}
/** Файл хранилища; null — ключ хранилище видит, но файла в нём нет */
async function file(path, token, onPart) {
  const r = await http(`/contents/${path.split('/').map(encodeURIComponent).join('/')}`, token, onPart);
  if (r.ok) return r.body;
  if (r.status === 401) throw new AppError('Ключ не подошёл: он неверный, истёк или удалён', true);
  if (r.status === 429 || (r.status === 403 && r.busy)) throw new AppError('Слишком много запросов. Подожди немного');
  if (r.status >= 500) throw new AppError('GitHub временно не работает. Попробуй позже', false, true);
  if (r.status === 403) throw new AppError('Ключу не хватает права Contents: Read-only');
  if (r.status !== 404) throw new AppError(`GitHub отказал (код ${r.status})`);
  if ((await http('', token)).ok) return null;
  throw new AppError('Этот ключ не открывает хранилище. Проверь, что в нём выбран нужный репозиторий', true);
}

export async function load(token = key()) {
  if (!token) throw new AppError('Вставь ключ', true);
  let body; for (let n = 1; ; n++) try { body = await file('catalog.json', token); break; } catch (e) { if (!e.retry || n >= 3) throw e; }
  if (!body) return [];
  let apps; try { apps = JSON.parse(await body.text()).apps; } catch { throw new AppError('Список приложений повреждён. Опубликуй его заново'); }
  const live = new Set(apps.flatMap((a) => a.versions).flatMap((v) => v.parts || [])); // куски снятых версий не копим
  await saved.drop([...(await saved.keys())].filter((s) => !live.has(s)));
  return apps;
}
/** Ключ запоминается, только если действительно открыл хранилище */
export async function signIn(token, until) {
  if (/^(ghp|gho|ghu|ghs|ghr)_/.test(token)) throw new AppError('Это слишком сильный ключ. Нужен тот, что начинается с github_pat_');
  if (!/^github_pat_\w+$/.test(token)) throw new AppError('Это не похоже на ключ. Он начинается с github_pat_');
  const days = daysTo(until);
  if (!(days >= 0)) throw new AppError(days < 0 ? 'Эта дата уже прошла' : 'Укажи, до какого числа действует ключ');
  if (days > MAX_DAYS) throw new AppError('Слишком далёкая дата: ключ живёт не дольше 366 дней');
  const apps = await load(token); localStorage.setItem(KEY, token); localStorage.setItem(UNTIL, until); return apps;
}

/** Отдаёт файл, только если сошлись все куски и общая сумма. После обрыва продолжает с того же места */
export async function download(v, on) {
  const token = key(); if (!token) throw new AppError('Вставь ключ', true);
  const get = async (path, onPart) => { const b = await file(path, token, onPart); if (!b) throw new AppError('Этого файла в хранилище нет'); return b.arrayBuffer(); };
  try { return await assemble(v, get, saved, on); } catch (e) { throw e.damaged ? new AppError('Файл приходит повреждённым, поэтому не сохранён. Попробуй позже') : e; }
}
/** Сколько байт версии уже лежит в этом браузере */
export async function savedBytes(v) {
  const have = await saved.keys(); return v.parts.reduce((n, sum, i) => n + (have.has(sum) ? partSize(v, i) : 0), 0);
}

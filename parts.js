// Файл лежит в хранилище кусками: у каждого своя SHA-256. Обрыв стоит одного куска, а не всего файла.
// Этот же код работает в key.cmd, поэтому здесь нет ничего от браузера.
export const TIMING = { tries: 5, pause: 1000, stall: 20000 }; // попыток на кусок; первая пауза, дальше вдвое дольше; сколько терпеть тишину
export const hash = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const partPath = (v, i) => `${v.file_path}/${String(i + 1).padStart(3, '0')}`;
export const partSize = (v, i) => Math.min(v.part_size, v.size - i * v.part_size);
const damaged = () => Object.assign(new Error('damaged'), { damaged: true, retry: true });

/** get(путь, сколькоПришло) → ArrayBuffer; повторяем только ошибки с retry. saved хранит готовые куски по их SHA-256 */
export async function assemble(v, get, saved, on = {}) {
  const all = []; let done = 0; on.bytes?.(0);
  for (let i = 0; i < v.parts.length; i++) {
    const sum = v.parts[i]; let b = await saved.get(sum);
    if (b && (await hash(b)) !== sum) b = null;
    for (let n = 1; !b; n++) {
      try {
        const x = await get(partPath(v, i), (k) => on.bytes?.(done + k));
        if (x.byteLength !== partSize(v, i) || (await hash(x)) !== sum) throw damaged();
        b = x; await saved.put(sum, b);
      } catch (e) {
        on.bytes?.(done);
        if (!e.retry || n >= TIMING.tries) throw e;
        on.retry?.(n + 1, e); await new Promise((r) => { setTimeout(r, TIMING.pause * 2 ** (n - 1)); });
      }
    }
    all.push(b); done += b.byteLength; on.bytes?.(done);
  }
  on.check?.(); const file = new Blob(all);
  const ok = file.size === v.size && (await hash(await file.arrayBuffer())) === v.sha256;
  await saved.drop(v.parts); // собран — куски не нужны; не сошёлся — начинать с чистого
  if (!ok) throw damaged();
  return file;
}
/** Больше нуля — версия a новее b: 0.22.10 новее 0.22.9 */
export const cmp = (a, b) => { const [x, y] = [a, b].map((s) => String(s || 0).split('.').map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

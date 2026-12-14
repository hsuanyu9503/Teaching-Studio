// 班級選擇與管理對話框：教材庫與編輯器共用。
import * as store from '../lib/store.js';
import { menuDialog, promptDialog, confirmDialog, toast } from '../ui/dialog.js';

/** 新增班級，回傳班級 id（取消回傳 null） */
export async function addClass() {
  const name = await promptDialog({ title: '新增班級', placeholder: '例如：301、五年甲班', ok: '新增' });
  if (!name) return null;
  const c = await store.createClass(name);
  return c.id;
}

/**
 * 選一個班級（可當場新增）。
 * @param {{title:string, current?:string, withTemplate?:boolean}} o current 可為 'tpl' 或班級 id
 * @returns {Promise<string|null>} 'tpl'、班級 id 或 null
 */
export async function pickClass({ title, current, withTemplate = false }) {
  const classes = await store.listClasses();
  const items = [];
  if (withTemplate) items.push({ v: 'tpl', label: '備課範本', on: current === 'tpl' });
  for (const c of classes) items.push({ v: 'c:' + c.id, label: c.name, on: current === c.id });
  items.push({ v: 'new', label: '＋ 新增班級' });
  const v = await menuDialog({ title, items, note: classes.length ? '' : '還沒有班級。先新增一個班級，這個班的上課筆跡會和範本分開存。' });
  if (!v) return null;
  if (v === 'new') return addClass();
  return v === 'tpl' ? 'tpl' : v.slice(2);
}

/** 班級管理：新增、重新命名、刪除 */
export async function manageClasses() {
  for (;;) {
    const classes = await store.listClasses();
    const v = await menuDialog({
      title: '班級',
      note: classes.length ? '點班級可以重新命名或刪除。' : '還沒有班級。同一份備課範本可以給多個班級上課，各班的筆跡分開存。',
      items: [...classes.map((c) => ({ v: c.id, label: c.name })), { v: 'new', label: '＋ 新增班級' }],
      cancel: '完成',
    });
    if (!v) return;
    if (v === 'new') { await addClass(); continue; }
    const c = classes.find((x) => x.id === v);
    const act = await menuDialog({ title: c.name, items: [{ v: 'rename', label: '重新命名' }, { v: 'del', label: '刪除班級', danger: true }] });
    if (act === 'rename') {
      const name = await promptDialog({ title: '重新命名班級', value: c.name });
      if (name) await store.renameClass(c.id, name);
    } else if (act === 'del') {
      const ok = await confirmDialog({ title: `刪除「${c.name}」？`, body: '這個班在所有教材上的上課筆跡都會一起刪除，備課範本不受影響。無法復原。', ok: '刪除', danger: true });
      if (ok) { await store.deleteClass(c.id); toast('已刪除班級'); }
    }
  }
}

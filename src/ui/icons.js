// 線條圖示（24×24，描邊由 CSS 控制）
const s = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  pen: s('<path d="M4 20l1.2-4.2L16.5 4.5a2.1 2.1 0 013 3L8.2 18.8z"/><path d="M14.5 6.5l3 3"/>'),
  hl: s('<path d="M9 15l-2 5h5l1-2"/><path d="M8 15l8.5-10.5 3.5 3.5L11 16.5z"/><path d="M4 21h16" opacity=".5"/>'),
  eraser: s('<path d="M8.5 20h11"/><path d="M4.6 14.6l9.2-9.2a2 2 0 012.8 0l3 3a2 2 0 010 2.8L11 19.8a1 1 0 01-.7.2H7.6a1 1 0 01-.7-.3l-2.3-2.3a2 2 0 010-2.8z"/><path d="M9 10.2l5 5"/>'),
  lasso: s('<path d="M7 16.5C4.6 15.3 3 13.4 3 11c0-4 4-7 9-7s9 3 9 7-4 7-9 7c-1.2 0-2.3-.1-3.3-.4" stroke-dasharray="2.6 2.6"/><circle cx="7.5" cy="18" r="1.8"/><path d="M7 19.8c0 1.2-.8 2-2 2.2"/>'),
  undo: s('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>'),
  redo: s('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>'),
  more: s('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  home: s('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
  pages: s('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.5 3.5v17"/><path d="M5.8 7h1.6M5.8 10.5h1.6M5.8 14h1.6"/>'),
  prev: s('<path d="M15 5l-7 7 7 7"/>'),
  next: s('<path d="M9 5l7 7-7 7"/>'),
  up: s('<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>'),
  down: s('<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>'),
  trash: s('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 13h9l1-13"/><path d="M10 11v5M14 11v5"/>'),
  addPage: s('<path d="M14 3.5H7a2 2 0 00-2 2v13a2 2 0 002 2h10a2 2 0 002-2V8.5z"/><path d="M14 3.5v5h5"/><path d="M12 11.5v6M9 14.5h6"/>'),
  plus: s('<path d="M12 5v14M5 12h14"/>'),
  file: s('<path d="M14 3.5H7a2 2 0 00-2 2v13a2 2 0 002 2h10a2 2 0 002-2V8.5z"/><path d="M14 3.5v5h5"/><path d="M12 17.5v-6M9 14.5l3 3 3-3"/>'),
  users: s('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M15.5 14.6c2.6-.3 4.5 1.3 5 4.4"/>'),
  archive: s('<rect x="3.5" y="4" width="17" height="4.5" rx="1"/><path d="M5 8.5v10a1.5 1.5 0 001.5 1.5h11a1.5 1.5 0 001.5-1.5v-10"/><path d="M10 12.5h4"/>'),
  dots: s('<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>'),
};

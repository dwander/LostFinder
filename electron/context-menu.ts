import { app, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron';

/** 입력란·선택 텍스트용 오른쪽 클릭 메뉴. 개발 모드에서는 '요소 검사'를 추가한다 */
export function attachContextMenu(wc: WebContents): void {
  wc.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' });
    } else if (params.selectionText.trim()) {
      items.push({ role: 'copy' });
    }
    if (!app.isPackaged) {
      if (items.length > 0) items.push({ type: 'separator' });
      items.push({ label: '요소 검사', click: () => wc.inspectElement(params.x, params.y) });
    }
    if (items.length > 0) Menu.buildFromTemplate(items).popup();
  });
}

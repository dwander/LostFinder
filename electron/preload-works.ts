// 네이버 웍스 뷰의 프리로드 (sandbox + contextIsolation).
// 페이지(main world)에는 아무것도 노출하지 않는다. DOM 이벤트와 DOM 구조만 관찰한다.
import { ipcRenderer, webUtils } from 'electron';
import { WorksMessage } from './ipc';
import { SELECTORS } from './works-dom';

// ── 드롭 경로 수집 ─────────────────────────────────────────────
// capture 단계에서 경로만 읽고 preventDefault는 호출하지 않는다.
// 같은 드롭 이벤트가 그대로 네이버 웍스 페이지의 핸들러로 전달되어 업로드가 시작된다.
// (Windows CDP 재연·macOS 포크 없이 두 OS에서 같은 코드로 동작)
window.addEventListener(
  'drop',
  (event) => {
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const paths: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const p = webUtils.getPathForFile(file);
        if (p) paths.push(p);
      } catch {
        // 경로가 없는 항목(웹에서 끌어온 이미지 등)은 무시
      }
    }
    if (paths.length > 0) ipcRenderer.send(WorksMessage.drop, paths);
  },
  true,
);

// ── '올리기 실패' 창 감지 ──────────────────────────────────────
// 프리로드는 페이지가 새로 로드될 때마다 다시 실행되므로 주입을 다시 할 필요가 없다.
// 실패 창이 열릴 때마다 한 번만 알리고, 창이 닫히면 다시 감지할 수 있게 초기화한다.
const SETTLE_MS = 300; // 목록이 채워질 시간을 잠깐 준다
let notified = false;
let pending: ReturnType<typeof setTimeout> | undefined;

function hasFailureItems(): boolean {
  return document.querySelector(SELECTORS.failureItem) !== null;
}

function check(): void {
  if (!hasFailureItems()) {
    notified = false;
    if (pending) {
      clearTimeout(pending);
      pending = undefined;
    }
    return;
  }
  // 업로드 중에는 DOM이 계속 바뀌므로 debounce가 아니라 한 번만 예약한다
  if (notified || pending) return;
  pending = setTimeout(() => {
    pending = undefined;
    if (!notified && hasFailureItems()) {
      notified = true;
      ipcRenderer.send(WorksMessage.failureDetected);
    }
  }, SETTLE_MS);
}

new MutationObserver(check).observe(document, { childList: true, subtree: true });

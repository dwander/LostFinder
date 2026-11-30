// 네이버 웍스 페이지 DOM 의존성을 한 곳에 모은다.
// 네이버 웍스가 화면 구조를 바꾸면 가장 먼저 이 파일을 확인한다.

export const SELECTORS = {
  /** '올리기 실패' 레이어 */
  failureLayer: '.ly_upload_fail',
  /** 실패 목록 항목. 하나라도 있으면 실패 창이 열린 것으로 본다 */
  failureItem: '.ly_upload_fail .upload_list li',
  /** 실패 파일명 (title 속성, 없으면 텍스트) */
  failureTitle: '.ly_upload_fail .upload_list li .info_area .title',
  /** 업로드 대상 폴더명 */
  targetFolder: '.ly_upload_fail .target_location .file_name',
} as const;

/** 실패 파일 목록과 대상 폴더명을 반환하는 스크립트 (executeJavaScript용) */
export const EXTRACT_SCRIPT = `(() => {
  const S = ${JSON.stringify(SELECTORS)};
  const files = [];
  document.querySelectorAll(S.failureTitle).forEach((el) => {
    const name = (el.getAttribute('title') || el.textContent || '').trim();
    if (name) files.push(name);
  });
  const folderEl = document.querySelector(S.targetFolder);
  return { files, folderName: folderEl ? (folderEl.textContent || '').trim() || null : null };
})()`;

/** 개발용 가짜 '올리기 실패' 레이어를 넣거나 뺀다. 'added' | 'removed' 반환 */
export const TOGGLE_TEST_LAYER_SCRIPT = `(() => {
  const existing = document.querySelector(${JSON.stringify(SELECTORS.failureLayer)});
  if (existing) {
    existing.remove();
    return 'removed';
  }
  const names = ['M4_00659.JPG', 'N4_00294.JPG', 'N4_00843.JPG', 'M4_00864.JPG',
                 'M4_00870.JPG', 'M4_00188.ARW', 'M4_00365.ARW', 'M4_00405.ARW'];
  const div = document.createElement('div');
  div.className = 'wbds_layer_common ly_upload_fail';
  div.style.cssText = 'position:fixed;top:50px;left:50px;z-index:9999;background:white;border:1px solid #ccc;padding:10px;max-height:80vh;overflow:auto;';
  const items = names.map((n) =>
    '<li><div class="info_area"><strong class="title" title="' + n + '">' + n + '</strong></div></li>').join('');
  div.innerHTML =
    '<div class="layer_head"><strong class="title"><span>올리기 실패</span><em>' + names.length + '</em></strong></div>' +
    '<div class="layer_body"><div class="layer_content">' +
    '<div class="target_location"><div class="wbds_box_cover">' +
    '<span class="wbds_folder"><i class="blind">드라이브</i></span>' +
    '<span class="file_name">LostFinder 테스트 폴더</span>' +
    '</div></div>' +
    '<ul class="upload_list">' + items + '</ul>' +
    '</div></div>';
  document.body.appendChild(div);
  return 'added';
})()`;

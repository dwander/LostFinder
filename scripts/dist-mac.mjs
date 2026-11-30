// macOS 설치 파일(.dmg) 빌드 + 서명 + (선택) 공증
//
// 사용법 (UI·Electron 번들은 먼저 `npm run build` — npm 스크립트가 함께 실행한다):
//   node scripts/dist-mac.mjs               서명된 DMG (공증 없음)        = npm run dist:mac
//   node scripts/dist-mac.mjs --notarize    배포용 — DMG 공증 + 스테이플  = npm run dist:mac:notarize
//   node scripts/dist-mac.mjs --arch=arm64  한 아키텍처만 (arm64 | x64 | all, 기본 all)
//
// 서명·공증 방침은 PiCell One(picell-gpui/build_app.sh)과 같다.
//   - 인증서는 CODESIGN_IDENTITY 환경변수로 받는다 (셸 프로필에 export 해 두면 항상 적용):
//       CODESIGN_IDENTITY="Developer ID Application: 이름 (팀ID)"
//     없으면 애드혹(-) 서명 — 이 Mac에서는 실행되지만 배포하면 Gatekeeper가 막는다.
//   - 인증서가 있으면 앱을 Hardened Runtime + 타임스탬프로 서명하고(electron-builder), DMG도 서명한다.
//   - 공증은 수 분씩 걸리므로 --notarize 를 준 때만 DMG를 공증하고 티켓을 스테이플한다.
//     DMG 공증에는 안의 앱도 포함되므로, DMG에서 꺼낸 앱도 Gatekeeper를 통과한다.
//   - 공증 자격증명은 키체인 프로필에서 읽는다 (기본 picell-notary, NOTARY_PROFILE 로 변경).
//     등록은 한 번: xcrun notarytool store-credentials <프로필> --apple-id <애플ID> --team-id <팀ID> --password <앱 암호>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function step(title) {
  console.log(`\n== ${title}`);
}

/** 명령을 실행한다. capture 면 출력을 돌려주고, 아니면 터미널에 그대로 보인다 */
function run(cmd, args, { capture = false, env = process.env, allowFail = false } = {}) {
  const result = spawnSync(cmd, args, {
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) fail(`${cmd} 실행 실패: ${result.error.message}`);
  const output = capture ? `${result.stdout ?? ''}${result.stderr ?? ''}` : '';
  if (result.status !== 0 && !allowFail) {
    if (output) console.error(output);
    fail(`${cmd} ${args[0] ?? ''} 실패 (exit ${result.status})`);
  }
  return { ok: result.status === 0, output };
}

// ── 옵션 ──────────────────────────────────────────────────────

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

let notarize = false;
let arch = 'all';
for (const arg of process.argv.slice(2)) {
  if (arg === '--notarize') notarize = true;
  else if (arg.startsWith('--arch=')) arch = arg.slice('--arch='.length);
  else fail(`알 수 없는 옵션: ${arg}`);
}
const archs = { arm64: ['arm64'], x64: ['x64'], all: ['arm64', 'x64'], both: ['arm64', 'x64'] }[arch];
if (!archs) fail(`지원하지 않는 --arch: ${arch} (arm64 | x64 | all)`);

const identity = process.env.CODESIGN_IDENTITY?.trim() || '-';
const adhoc = identity === '-';
const notaryProfile = process.env.NOTARY_PROFILE || 'picell-notary';

// 공증은 Developer ID 서명이 전제다 — 시작 전에 알려 준다
if (notarize && adhoc) fail('--notarize 는 Developer ID 서명이 필요합니다 — CODESIGN_IDENTITY 를 설정하세요.');
if (!existsSync('build/index.html') || !existsSync('dist-electron/main.cjs')) {
  fail('빌드 결과물이 없습니다 — 먼저 npm run build 를 실행하세요.');
}

const { productName, version } = JSON.parse(readFileSync('package.json', 'utf8'));

// ── 앱 패키징 + 서명 (electron-builder) ─────────────────────────

step(`앱 패키징 + 서명 (${adhoc ? '애드혹 — 이 Mac 전용' : `${identity}, Hardened Runtime`})`);
// electron-builder 는 인증서 이름을 "Developer ID Application:" 접두사 없이 받는다.
// 앱 공증은 끄고(DMG 단위로 아래에서 한다), 키체인 자동 탐색도 꺼서 지정한 인증서만 쓴다.
const qualifier = adhoc ? '-' : identity.replace(/^Developer ID Application:\s*/, '');
run(
  path.join('node_modules', '.bin', 'electron-builder'),
  ['--mac', 'dmg', ...archs.map((a) => `--${a}`), `-c.mac.identity=${qualifier}`, '-c.mac.notarize=false'],
  { env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } },
);

// ── 아키텍처별 검증 · DMG 서명 · 공증 ───────────────────────────

/** 앱 번들의 서명을 검증한다. 실패하면 종료 */
function verifyApp(app, label) {
  run('codesign', ['--verify', '--deep', '--strict', app]);
  if (!adhoc) {
    const info = run('codesign', ['-dvv', app], { capture: true }).output;
    if (!/flags=.*runtime/.test(info)) fail(`${label}: Hardened Runtime 으로 서명되지 않았습니다`);
    if (!/^Timestamp=/m.test(info)) fail(`${label}: 타임스탬프가 없습니다`);
    if (!info.includes(`Authority=${identity}`)) fail(`${label}: ${identity} 로 서명되지 않았습니다`);
  }
}

/**
 * DMG 안의 앱을 검증한다 — 실제로 배포되는 것은 release/mac*\/ 폴더가 아니라 DMG 안의 앱이고,
 * 폴더 쪽은 DMG 를 만든 뒤에 다른 빌드가 덮어쓸 수도 있다.
 * 디스크 이미지는 PiCell One 과 같이 hdiutil 대신 diskutil image 로 붙인다(macOS 27 에서 hdiutil 은 deprecated).
 */
function verifyAppInDmg(dmg) {
  const mountPoint = mkdtempSync(path.join(os.tmpdir(), 'lostfinder-dmg-'));
  run('diskutil', ['image', 'attach', '--readOnly', '--nobrowse', '--mountPoint', mountPoint, dmg], { capture: true });
  try {
    verifyApp(path.join(mountPoint, `${productName}.app`), `${path.basename(dmg)} 안의 앱`);
  } finally {
    run('diskutil', ['eject', mountPoint], { capture: true, allowFail: true });
    rmSync(mountPoint, { recursive: true, force: true });
  }
}

const results = [];
for (const a of archs) {
  const dmg = path.join('release', `${productName}-${version}-mac-${a}.dmg`);
  if (!existsSync(dmg)) fail(`결과물이 없습니다: ${dmg}`);

  step(`검증 (${a})`);
  verifyAppInDmg(dmg);
  console.log(`   ✓ DMG 안의 앱 서명 유효${adhoc ? ' (애드혹)' : ' (Developer ID, Hardened Runtime, 타임스탬프)'}`);

  // 애드혹으로는 DMG 를 서명·공증하지 않는다 — Gatekeeper 에 아무 의미가 없다
  if (!adhoc) {
    run('codesign', ['--force', '--timestamp', '--sign', identity, dmg], { capture: true });
    console.log(`   ✓ DMG 서명 (${identity})`);
  }

  if (notarize) {
    step(`공증 (${a}, 프로필: ${notaryProfile} — 업로드 후 애플 검사를 기다립니다. 수 분 걸립니다)`);
    // submit --wait 는 검사가 거부(Invalid)로 끝나도 성공 종료할 수 있어 status 를 직접 확인한다
    const submit = run('xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', notaryProfile, '--wait'], {
      capture: true,
      allowFail: true,
    });
    if (!submit.ok) {
      console.error(submit.output);
      fail(
        `공증 제출 실패 — 프로필이 없으면 먼저 등록하세요:\n` +
          `     xcrun notarytool store-credentials ${notaryProfile} --apple-id <애플ID> --team-id <팀ID> --password <앱 암호>`,
      );
    }
    const submissionId = submit.output.match(/^\s*id:\s*(\S+)/m)?.[1] ?? '<id>';
    if (!/status: Accepted/.test(submit.output)) {
      console.error(submit.output);
      fail(`공증 거부 — 사유 확인:\n     xcrun notarytool log ${submissionId} --keychain-profile ${notaryProfile}`);
    }
    run('xcrun', ['stapler', 'staple', dmg], { capture: true });
    // 최종 확인: Gatekeeper 관점에서 이 DMG 가 통과하는지 그대로 물어본다
    const assess = run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-v', dmg], {
      capture: true,
      allowFail: true,
    });
    if (!assess.ok) {
      console.error(assess.output);
      fail('Gatekeeper 평가 실패');
    }
    const source = assess.output.match(/source=(.*)/)?.[1] ?? '';
    console.log(`   ✓ 공증 완료 + 스테이플 (${source}, 제출 ID ${submissionId})`);
  }

  const sizeMb = (statSync(dmg).size / 1024 / 1024).toFixed(1);
  results.push(`${dmg} (${sizeMb} MB)`);
}

step('완료');
for (const line of results) console.log(`   ${line}`);
if (adhoc) {
  console.log('   ! 애드혹 서명 — 이 Mac 전용입니다. 배포하려면 CODESIGN_IDENTITY 를 설정하세요.');
} else if (!notarize) {
  console.log('   ! 공증하지 않았습니다 — 다른 Mac에 배포하려면 npm run dist:mac:notarize 로 빌드하세요.');
}

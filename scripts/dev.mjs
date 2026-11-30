// 개발 모드: Vite 개발 서버(UI, HMR) + Electron.
// Electron 쪽(electron/*.ts)을 고쳤다면 앱을 닫고 다시 실행한다.
import { spawn } from 'node:child_process';
import electronPath from 'electron';
import { createServer } from 'vite';
import { buildElectron } from './build-electron.mjs';

const server = await createServer();
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('Vite 개발 서버 주소를 알 수 없습니다.');
server.printUrls();

await buildElectron({ dev: true });

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, LOSTFINDER_DEV_URL: url },
});

const shutdown = async (code) => {
  await server.close();
  process.exit(code ?? 0);
};
child.on('exit', (code) => void shutdown(code));
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));

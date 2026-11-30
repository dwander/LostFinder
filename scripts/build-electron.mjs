// Electron 메인·프리로드를 dist-electron/*.cjs로 번들한다.
// 프리로드는 sandbox에서 실행되므로 electron 외의 모듈을 require하지 않도록 한 파일로 묶는다.
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

const entries = {
  main: 'electron/main.ts',
  'preload-ui': 'electron/preload-ui.ts',
  'preload-works': 'electron/preload-works.ts',
};

export async function buildElectron({ dev = false } = {}) {
  await Promise.all(
    Object.entries(entries).map(([name, entry]) =>
      build({
        entryPoints: [entry],
        outfile: `dist-electron/${name}.cjs`,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        external: ['electron'],
        sourcemap: dev ? 'inline' : false,
        logLevel: 'warning',
      }),
    ),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildElectron();
  console.log('Electron 번들 완료: dist-electron/');
}

// 로컬 파일 작업: 원본 파일 찾기, 백업 복사, 폴더 탐색.
import { promises as fs, type Dirent } from 'node:fs';
import path from 'node:path';
import type { BackupProgress, BackupResult, FailedFile } from '../src/lib/types';

/**
 * 파일명 비교용 정규화.
 * - NFC: macOS 파일 시스템의 한글 이름은 NFD(자모 분리)일 수 있고, 네이버 웍스 화면에서 읽은 이름은 NFC다.
 * - 영문 대소문자만 무시한다. (기존 eq_ignore_ascii_case와 같은 규칙)
 */
export function normalizeName(name: string): string {
  return name.normalize('NFC').replace(/[A-Z]/g, (c) => c.toLowerCase());
}

async function readDir(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return []; // 읽을 수 없는 폴더는 건너뛴다
  }
}

/**
 * 원본 폴더 하위 전체에서 실패 파일명과 같은 파일을 찾는다.
 * 각 실패 항목은 깊이 우선 순회에서 처음 만난 파일 하나와 매칭된다.
 * 같은 이름이 목록에 여러 번 있으면 발견 순서대로 하나씩 배정한다.
 */
export async function findFiles(sourcePath: string, fileNames: string[]): Promise<FailedFile[]> {
  const results: FailedFile[] = fileNames.map((name) => ({ name, found: false }));

  const pending = new Map<string, number[]>();
  results.forEach((r, i) => {
    const key = normalizeName(r.name);
    const list = pending.get(key);
    if (list) list.push(i);
    else pending.set(key, [i]);
  });
  let remaining = results.length;

  async function walk(dir: string): Promise<void> {
    for (const entry of await readDir(dir)) {
      if (remaining === 0) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const list = pending.get(normalizeName(entry.name));
        const index = list?.shift();
        if (index === undefined) continue;
        results[index] = {
          name: results[index].name,
          found: true,
          sourcePath: full,
          relativePath: path.relative(sourcePath, full),
        };
        remaining -= 1;
      }
    }
  }

  if (remaining > 0) await walk(sourcePath);
  return results;
}

/**
 * 찾은 파일을 원본 폴더 기준 상대 경로 그대로 백업 폴더에 복사한다. 같은 경로의 파일은 덮어쓴다.
 */
export async function backupFiles(
  backupPath: string,
  files: FailedFile[],
  onProgress: (progress: BackupProgress) => void,
): Promise<BackupResult> {
  const backupDir = path.resolve(backupPath);
  await fs.mkdir(backupDir, { recursive: true });

  const targets = files.filter((f) => f.found && f.sourcePath && f.relativePath);
  const total = targets.length;
  let copied = 0;
  let failed = 0;

  for (const [index, file] of targets.entries()) {
    onProgress({
      current: index + 1,
      total,
      percent: ((index + 1) / total) * 100,
      fileName: file.name,
    });

    const dest = path.resolve(backupDir, file.relativePath!);
    // 상대 경로가 백업 폴더 밖을 가리키면 복사하지 않는다
    if (dest !== backupDir && !dest.startsWith(backupDir + path.sep)) {
      failed += 1;
      continue;
    }
    try {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(file.sourcePath!, dest);
      copied += 1;
    } catch {
      failed += 1;
    }
  }
  return { copied, failed };
}

export async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** 경로가 없으면 존재하는 가장 가까운 상위 경로를 반환한다 */
export async function findValidParentPath(p: string): Promise<string | null> {
  if (!p) return null;
  let current = path.resolve(p);
  while (!(await exists(current))) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return current;
}

/**
 * 실패 창의 업로드 대상 폴더명과 같은 이름의 폴더를 찾는다.
 * 현재 폴더 이름이 같으면 그대로, 아니면 조상 폴더를 한 단계씩 올라가며 그 바로 아래 하위 폴더를 확인한다.
 */
export async function findFolderByName(basePath: string, folderName: string): Promise<string | null> {
  const target = folderName.normalize('NFC');
  const base = path.resolve(basePath);
  if (path.basename(base).normalize('NFC') === target) return basePath;

  let current = base;
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    for (const entry of await readDir(parent)) {
      if (entry.isDirectory() && entry.name.normalize('NFC') === target) {
        return path.join(parent, entry.name);
      }
    }
    current = parent;
  }
}

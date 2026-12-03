import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 配置漂移防线：断言 tsconfig.json 与 tsconfig.fast.json 的关键编译选项一致。
// 快检配置缺项时的症状是「假错误」而非「不检查」（如缺 target 报 TS2802），
// 此测试兜住这类退化。
describe('tsconfig 一致性', () => {
  const main = JSON.parse(readFileSync(join(__dirname, '../tsconfig.json'), 'utf8'));
  const fast = JSON.parse(readFileSync(join(__dirname, '../tsconfig.fast.json'), 'utf8'));

  const KEYS = [
    'target',
    'lib',
    'module',
    'moduleResolution',
    'isolatedModules',
    'useDefineForClassFields',
    'strict',
    'skipLibCheck',
    'noUnusedLocals',
    'noUnusedParameters',
    'noFallthroughCasesInSwitch',
  ] as const;

  for (const key of KEYS) {
    it(`${key} 一致`, () => {
      expect(fast.compilerOptions[key]).toEqual(main.compilerOptions[key]);
    });
  }
});

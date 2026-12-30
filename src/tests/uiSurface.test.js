import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dict } from '../i18n.js';

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const mainJs = readFileSync(join(process.cwd(), 'src/main.js'), 'utf8');
const css = readFileSync(join(process.cwd(), 'src/style.css'), 'utf8');

describe('public UI surface', () => {
  it('does not expose restore JSON controls in the archive view', () => {
    expect(html).not.toContain('arch-vault');
    expect(html).not.toContain('btn-export');
    expect(html).not.toContain('btn-import');
    expect(html).not.toContain('SAVE RESTORE FILE');
  });

  it('uses plain wording for destructive and task-splitting controls', () => {
    expect(dict.en.btnDelete).toBe('Delete');
    expect(dict.en.btnAISubdivide).toBe('Split task');

    expect(dict.ko.btnDelete).toBe('삭제');
    expect(dict.ko.btnAISubdivide).toBe('작업 나누기');
    expect(dict.ko.btnAISubdivide).not.toContain('AI');
    expect(JSON.stringify(dict.ko)).not.toContain('영구 폐기');
  });

  // 삭제는 되묻지 않는 대신 되돌릴 수 있어야 함
  it('삭제한 뒤 되돌리는 단추가 있다', () => {
    expect(dict.ko.btnUndo).toBeTruthy();
    expect(mainJs).toContain("t('btnUndo')");
  });

  it('두 언어의 문구 키가 같고, 화면이 쓰는 키가 모두 있다', () => {
    // 영어 단수 문구(…One)는 영어에만 있음
    const base = (d) => Object.keys(d).filter((k) => !(k.endsWith('One') && k.slice(0, -3) in d)).sort();
    expect(base(dict.en)).toEqual(base(dict.ko));
    const used = [
      ...[...html.matchAll(/data-i18n(?:-ph|-label)?="([^"]+)"/g)].map((m) => m[1]),
      ...[...mainJs.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1])
    ];
    expect(used.length).toBeGreaterThan(100);
    expect([...new Set(used)].filter((k) => !(k in dict.ko))).toEqual([]);
  });

  it('화면 코드가 찾는 요소가 index.html에 모두 있다', () => {
    const made = ['btn-split-apply'];
    const ids = [...new Set([...mainJs.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]))];
    expect(ids.filter((id) => !made.includes(id) && !html.includes(`id="${id}"`))).toEqual([]);
  });

  it('uses only the unified pixel font stack (no JetBrains/Inter/Courier)', () => {
    // The insight block used to set an inline JetBrains Mono font, which broke
    // the pixel tone-and-manner. All font-family must go through --font-* vars.
    for (const src of [html, mainJs]) {
      expect(src).not.toContain('JetBrains');
      expect(src).not.toContain('Courier');
    }
    // Any inline font-family in main.js must reference a pixel font variable.
    const inlineFonts = mainJs.match(/font-family:\s*[^;"']+/g) || [];
    inlineFonts.forEach((decl) => expect(decl).toContain('var(--font'));
    // The CSS only declares JetBrains inside an explanatory comment, never as a value.
    expect(css).not.toMatch(/font-family:[^;]*JetBrains/);
  });

  it('no longer wraps UI labels in [ ] brackets', () => {
    // No dictionary value should be wrapped in the old "[ … ]" terminal style.
    const allValues = [...Object.values(dict.en), ...Object.values(dict.ko)];
    const stillBracketed = allValues.filter((v) => typeof v === 'string' && /^\[ .* \]$/.test(v));
    expect(stillBracketed).toEqual([]);
  });
});

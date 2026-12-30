import { describe, expect, it } from 'vitest';
import { generateSubdivisionBlocks } from '../services/subdivide.service.js';

describe('작업 나누기 한국어 단계', () => {
  it('단계 이름만 한국어로 바뀌고 시간 배분은 영어와 같다', () => {
    const ko = generateSubdivisionBlocks('보고서 초안 작성', 90, 'ko');
    const en = generateSubdivisionBlocks('보고서 초안 작성', 90);
    expect(ko.map((b) => b.dur)).toEqual(en.map((b) => b.dur));
    expect(ko.reduce((sum, b) => sum + b.dur, 0)).toBe(90);
    ko.forEach((b) => expect(b.title).toMatch(/^보고서 초안 작성 · [가-힣 ]+$/));
  });
});

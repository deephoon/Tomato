import { describe, expect, it } from 'vitest';
import { parseQuickInput } from '../services/quickInput.service.js';

// 2026-12-31은 목요일
const now = new Date(2026, 11, 31, 10, 0);
const read = (text) => parseQuickInput(text, now);

describe('parseQuickInput', () => {
  it('제목만 적으면 제목만 돌려줌', () => {
    expect(read('  보고서   초안 ')).toEqual({ title: '보고서 초안' });
    expect(read('')).toEqual({ title: '' });
  });

  it('끝에 적은 시간을 집중 시간으로 읽음', () => {
    expect(read('보고서 초안 45분')).toEqual({ title: '보고서 초안', focusMinutes: 45 });
    expect(read('시험공부 1시간 30분')).toEqual({ title: '시험공부', focusMinutes: 90 });
    expect(read('시험공부 1시간 반')).toEqual({ title: '시험공부', focusMinutes: 90 });
    expect(read('write draft 50 min')).toEqual({ title: 'write draft', focusMinutes: 50 });
    expect(read('읽기 999분').focusMinutes).toBe(180);
  });

  it('제목에 든 숫자는 건드리지 않음', () => {
    expect(read('5분 발표 준비')).toEqual({ title: '5분 발표 준비' });
    expect(read('3장 읽기')).toEqual({ title: '3장 읽기' });
    expect(read('토마토 v2m 정리')).toEqual({ title: '토마토 v2m 정리' });
    expect(read('오늘의집 구경')).toEqual({ title: '오늘의집 구경' });
  });

  it('거리 · 구절 · 이름에 든 숫자를 시간으로 읽지 않음', () => {
    for (const text of ['수영 100m', '달리기 400m', '수영 50m', 'run 400m', 'Read chapter 3 m', '요한복음 3:16', '축구 분석 2:10', '3시 세끼 몰아보기', '12시 방향 배경 그리기', '9시 뉴스 요약']) {
      expect(read(text)).toEqual({ title: text });
    }
    expect(read('내일 회의 3:30')).toEqual({ title: '회의', date: '2027-01-01', time: '15:30' });
    expect(read('회의 14:00')).toEqual({ title: '회의', time: '14:00' });
  });

  it('날짜 · 시각 · 시간을 함께 읽음', () => {
    expect(read('내일 오후 3시 회의 준비 45분')).toEqual({ title: '회의 준비', date: '2027-01-01', time: '15:00', focusMinutes: 45 });
    expect(read('모레 9:30 운동')).toEqual({ title: '운동', date: '2027-01-02', time: '09:30' });
    expect(read('회의 준비 내일 3시 반에')).toEqual({ title: '회의 준비', date: '2027-01-01', time: '15:30' });
    expect(read('tomorrow 2pm review 30m')).toEqual({ title: 'review', date: '2027-01-01', time: '14:00', focusMinutes: 30 });
  });

  it('요일과 월일을 다가오는 날짜로 읽음', () => {
    expect(read('목요일 회의').date).toBe('2026-12-31');
    expect(read('월요일 회의').date).toBe('2027-01-04');
    expect(read('다음 주 월요일 회의').date).toBe('2027-01-04');
    expect(read('다음 주 일요일 회의').date).toBe('2027-01-10');
    expect(read('1월 3일 회의').date).toBe('2027-01-03');
    expect(read('2월 30일 회의')).toEqual({ title: '2월 30일 회의' });
  });

  it('날짜만 적으면 제목으로 둠', () => {
    expect(read('내일')).toEqual({ title: '내일' });
    expect(read('25분')).toEqual({ title: '25분' });
  });

  it('오전 · 오후가 없는 이른 시각은 낮으로 봄', () => {
    expect(read('3시 치과').time).toBe('15:00');
    expect(read('9시 출근').time).toBe('09:00');
    expect(read('새벽 5시 달리기').time).toBe('05:00');
    expect(read('밤 11시 마감').time).toBe('23:00');
    expect(read('밤 12시 마감')).toEqual({ title: '밤 12시 마감' });
  });
});

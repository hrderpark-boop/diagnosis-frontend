// (2026-12-10 P26-6) 5점 척도 리포트의 화면 문구.
// 백엔드가 리포트 응답에 scale_info(scale = 5)를 실어 준 리포트에만 쓴다. 이 칸이 없는 리포트(옛 척도)는 화면이 글자까지 종전과 같다.

export type ScaleInfo = {
  scale: number;
  sub_max?: number;
  overall?: { level: number; label: string; meaning: string } | null;
  captions?: Partial<Record<'overall' | 'area' | 'sub' | 'specificity', string>>;
};

export const isScale5 = (info: ScaleInfo | null | undefined): boolean => !!info && info.scale === 5;

// 백엔드가 내려 준 문구를 먼저 쓰고, 없을 때만 아래 문구를 쓴다(같은 문장).
const FALLBACK: Record<'overall' | 'area' | 'sub' | 'specificity', string> = {
  overall: '하위역량 5.0 만점 · 영역 점수는 하위역량 평균, 종합은 영역 평균',
  area: '하위역량 평균 · 5.0 만점',
  sub: '하위역량은 Lv.1~5 를 점수 1.0~5.0 으로, 0.5 단위로 표시합니다. 다음 단계의 행동이 일부 확인되면 0.5 를 더합니다',
  specificity: '사례의 구체성 : 답변에 상황·행동·결과가 얼마나 구체적으로 담겼는지를 높음·보통·낮음으로 표시합니다. 점수에는 반영되지 않습니다.',
};

export const s5Caption = (info: ScaleInfo | null | undefined, key: keyof typeof FALLBACK): string =>
  info?.captions?.[key] || FALLBACK[key];

// (2026-12-13 P27-0) 02 절의 낱말 — 5점 척도 리포트는 '자가진단'·'대화 진단'으로 쓴다. 옛 척도 리포트는 종전 낱말 그대로(적용 여부는 판정 뒤).
//   해석·요약 문장은 백엔드(self_view)가 같은 낱말로 내려 준다.
export const selfViewWords = (scale5: boolean): { title: string; self: string; measured: string } => scale5
  ? { title: '초반 자가진단과 대화 진단 비교', self: '자가진단', measured: '대화 진단' }
  : { title: '스스로 보는 나와 대화에 드러난 나', self: '스스로 보는 나', measured: '대화에 드러난 나' };

// 가점 값 → 사례의 구체성(백엔드 specificity 가 없을 때만 쓴다. 구간은 백엔드 report_scale.py 와 같다)
export const specificityOf = (starBonus: unknown): string | null => {
  const v = Number(starBonus);
  if (starBonus === null || starBonus === undefined || Number.isNaN(v)) return null;
  return v >= 0.4 ? '높음' : v >= 0.2 ? '보통' : '낮음';
};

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

// (2026-12-13 P27-0 · P27-1 · P27-2) 02 절의 낱말 — '자가 진단'·'심층 진단'(P27-2 사용자 지시. 그 앞은 '자가진단'·'대화 진단'). 두 척도의 리포트 모두(화면·PDF).
//   해석·요약 문장은 백엔드(self_view)가 같은 낱말로 내려 준다.
export const SELF_VIEW_WORDS = { title: '자가 진단과 심층 진단 비교', self: '자가 진단', measured: '심층 진단' } as const;

// 가점 값 → 사례의 구체성(백엔드 specificity 가 없을 때만 쓴다. 구간은 백엔드 report_scale.py 와 같다)
export const specificityOf = (starBonus: unknown): string | null => {
  const v = Number(starBonus);
  if (starBonus === null || starBonus === undefined || Number.isNaN(v)) return null;
  return v >= 0.4 ? '높음' : v >= 0.2 ? '보통' : '낮음';
};

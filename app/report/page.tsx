"use client";

import React, { useState, useEffect, Suspense, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import apiClient from '@/lib/api';
import { adminTokenFromCookie, exchangeViewToken, getViewerToken } from '@/lib/api';
import { AnalysisProgress, fetchAnalysisProgress, isProgressRunning } from '@/lib/analysisProgress';
import AnalysisChecklist from '@/components/AnalysisChecklist';
import ParticipantHeader, { ParticipantMobileStep } from '@/components/participant/ParticipantHeader';
import { getKeyToNameMap, getSubCompetenciesMap, fetchFramework, FrameworkCompetency } from '@/lib/framework';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import './report.css';
import { useRollingScores, finishReportMotion, buildCompareLevels, OrgCompare } from './reportMotion';
import ReportNextStep from './ReportNextStep';
import { ScaleInfo, isScale5, s5Caption, specificityOf, SELF_VIEW_WORDS } from '@/lib/scale5';

// 미리보기(?demo=compare) 전용 추천 교육 예시. 실제 리포트에서는 백엔드 course_recommendation 만 쓴다.
const DEMO_COURSE_RECOMMENDATION = {
  intro: '진단 결과 점수가 낮고 대화 근거가 확인된 하위역량을 우선으로, 다음 단계로 도약하는 데 필요한 과정을 골랐습니다.',
  growth: [
    { type: '성장 집중', track: 'A', track_format: '워크숍', category: '사람관리', course: '피드백 대화 스킬', subtitle: '구체적 행동 근거로 피드백하고 합의된 다음 행동을 남긴다', sub_competency: '코칭과 피드백', level: 2, score: 2.1, reason_overview: '피드백을 미루거나 일반론으로 전달하는 패턴이 대화에서 반복되었습니다.', reason_bullets: ['저성과 팀원 면담을 분기 말까지 미룬 사례', '피드백 후 후속 점검 약속이 없었음'] },
    { type: '성장 집중', track: 'B', track_format: '온라인 4주', category: '성과관리', course: '목표 설정과 실행 점검', subtitle: '팀 목표를 측정 가능한 지표로 쪼개고 주간 점검 루틴을 만든다', sub_competency: '목표설정 및 공유', level: 2, score: 2.4, reason_overview: '목표는 공유했지만 진척을 확인하는 기준이 모호했습니다.', reason_bullets: ['분기 목표 변경 시 기준 재정의가 늦어짐'] },
    { type: '성장 집중', track: 'C', track_format: '워크숍 반일', category: '사람관리', course: '갈등 조정 실습', subtitle: '이해관계가 엇갈리는 상황에서 합의점을 구조적으로 찾는다', sub_competency: '갈등 조정', level: 2, score: 2.6, reason_overview: '갈등 상황에서 결정을 위임하거나 회피한 사례가 있었습니다.', reason_bullets: ['부서 간 일정 충돌을 상위 보고로 넘긴 사례'] },
  ],
  strength: { type: '강점 활용', is_strength: true, track: 'D', track_format: '코칭', category: '일관리', course: '우선순위 의사결정', subtitle: '기준을 먼저 세우고 설명하는 강점을 팀 운영 원칙으로 확장한다', sub_competency: '자원 배분', level: 4, score: 3.8, reason_overview: '기준을 먼저 세우고 그 기준으로 설명한 행동이 여러 번 확인되었습니다.', reason_bullets: ['보류 과제 선정 기준을 주간 회의에서 공유'] },
};

// ----------------------------------------------------------------------
// [ICONS]
// ----------------------------------------------------------------------
const ChevronIcon = ({ className }: { className?: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

// ----------------------------------------------------------------------
// [SECTION HEAD] - 샘플 b/report.html 의 섹션 머리(.fm-num 번호 + 영문 눈썹 + 국문 제목 + 하단 괘선)
//  순수 표시용(데이터·상태 없음). 스타일은 report.css 의 .fm-report-shead.
// ----------------------------------------------------------------------
const SectionHead = ({ no, en, ko, className = '' }: { no: string; en: string; ko: string; className?: string }) => (
  <div className={`fm-report-shead ${className}`}>
    <span className="fm-num">{no}</span>
    <div>
      <div className="fm-eyebrow">{en}</div>
      <h2>{ko}</h2>
    </div>
  </div>
);

// 02 Self View 표의 한 줄 - 백엔드(/reports/{sid} → self_view.rows) 값 그대로 표시한다.
type SelfViewRow = {
  key: string;
  name: string;
  self: number | null;
  measured: number | null;
  diff: number | null;
  kind: 'self_higher' | 'self_lower' | 'match' | 'unmeasured' | 'reference';
  interpretation: string;
};

// ----------------------------------------------------------------------
// [PDF 캡처 - 복제본 속 그래프(<svg>) 크기 되돌리기]
// ----------------------------------------------------------------------
// (2026-12-09 P25) html2canvas 는 <svg> 를 그림으로 바꾸려고, 복제할 때 '지금 창'에서 계산된 스타일을 전부 인라인으로 박는다
//   (html2canvas 1.4.1 DocumentCloner.cloneNode: isSVGElementNode → copyCSSStyles). 맨 바깥 <svg> 의 width·height·margin 도
//   지금 창의 px 값으로 박혀서, 캡처 폭을 고정한 복제본(1280px 가상 창, 266cbf8)에서도 지금 창 크기가 그대로 남는다.
//   → 좁은 창(767px 이하 한 단 배치)에서 저장하면 역량 밸런스 그림이 칸보다 커져 양옆 글자가 잘리고(12/09 운영 PDF: 그림 높이로 역산하면 폭 약 740px 창 — 추정),
//     세부 역량 그림은 480px 로 남아 오른쪽 목록(수준 표시)을 칸 밖으로 밀어냈다.
//   배치에 따라 달라지는 값만 지워 복제본의 배치(클래스·속성)를 따르게 한다. 색·글꼴 같은 나머지 인라인 값은 그림 변환에 필요하므로 둔다.
const PDF_SVG_BOX_PROPS = [
  'width', 'height', 'inline-size', 'block-size',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'margin-inline-start', 'margin-inline-end', 'margin-block-start', 'margin-block-end',
];
const resetClonedSvgBox = (root: HTMLElement) => {
  root.querySelectorAll<SVGSVGElement>('svg').forEach((svg) => {
    if (svg.parentElement?.closest('svg')) return;   // 맨 바깥 <svg> 만(안쪽은 viewBox 좌표계)
    PDF_SVG_BOX_PROPS.forEach((p) => svg.style.removeProperty(p));
  });
};

// ----------------------------------------------------------------------
// [MAIN RADAR CHART - 메인 역량 밸런스]
// ----------------------------------------------------------------------
const RadarChart = ({
  data,
  competencies,
  maxScore,
  selfScores,
  groupAverages,
  displayData,
}: {
  data: any;
  /** 등장 효과 중 표시할 값(굴러가는 점수). 없으면 data 그대로 */
  displayData?: Record<string, number | null> | null;
  competencies: Array<{ key: string; name: string }>;
  maxScore: number;
  /** 자가진단 대역량 점수(같은 1~5 축). null 이면 자가 폴리곤을 그리지 않는다. */
  selfScores?: Record<string, number | null> | null;
  /** 그룹 평균(available 일 때만 전달). 값이 null 인 축은 건너뛴다(0 처리 금지). */
  groupAverages?: Record<string, number | null> | null;
}) => {
  const safeData = data || {};
  const safeMax = maxScore || 5;
  // 겹침 폴리곤용 값 추출 - 백엔드 값 그대로(계산 없음). 숫자가 아니면 null.
  const overlayValues = (src?: Record<string, number | null> | null): Array<number | null> | null =>
    src ? competencies.map((c) => { const v = src[c.key] ?? src[c.name]; return typeof v === 'number' ? v : null; }) : null;
  const selfVals = overlayValues(selfScores);
  const groupVals = overlayValues(groupAverages);
  // B: 미측정(null) 역량은 0점이 아니라 '빈 점 + 회색 점선 축'으로 그려 빈칸이 보이게 한다.
  const stats = competencies.map((c) => {
    const raw = safeData[c.name] ?? safeData[c.key];  // 과거 포맷 호환 유지
    const shown = displayData ? displayData[c.name] : undefined;
    const value = typeof raw === 'number' ? (typeof shown === 'number' ? shown : raw) : null;
    return { label: c.name, value };
  });

  const size = 300; const center = size / 2; const radius = 85;
  const angleStep = stats.length > 0 ? (Math.PI * 2) / stats.length : 0;

  const getPoint = (value: number, index: number) => {
    const angle = index * angleStep - Math.PI / 2;
    const r = (value / safeMax) * radius;
    return { x: center + r * Math.cos(angle), y: center + r * Math.sin(angle) };
  };

  const levels = Array.from({ length: safeMax }, (_, i) => i + 1);
  const measuredPts = stats
    .map((stat, i) => (stat.value === null ? null : getPoint(stat.value, i)))
    .filter((p): p is { x: number; y: number } => p !== null);
  const points = measuredPts.map(p => `${p.x},${p.y}`).join(" ");

  // 겹침 폴리곤(채움 없음): 인접한 두 축에 모두 값이 있을 때만 선분으로 잇는다.
  //  값이 없는 축은 0 으로 내리지 않고 건너뛴다 → 그 축 양옆 선분이 비어 빈칸이 보인다.
  const renderOverlay = (vals: Array<number | null>, stroke: string, dash: string | undefined, keyPrefix: string) => {
    const n = vals.length;
    return (
      <g>
        {vals.map((v, i) => {
          const j = (i + 1) % n;
          const w = vals[j];
          if (v === null || w === null || n < 2) return null;
          const a = getPoint(v, i); const b = getPoint(w, j);
          return <line key={`${keyPrefix}-l${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth="1.6" strokeDasharray={dash} strokeLinecap="round" />;
        })}
        {vals.map((v, i) => {
          if (v === null) return null;
          const p = getPoint(v, i);
          return <circle key={`${keyPrefix}-c${i}`} cx={p.x} cy={p.y} r="2.6" fill="white" stroke={stroke} strokeWidth="1.4" />;
        })}
      </g>
    );
  };

  return (
    <div className="flex justify-center items-center py-2 w-full h-full">
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        {levels.map((level) => (
          <polygon key={level} points={stats.map((_, i) => { const p = getPoint(level, i); return `${p.x},${p.y}`; }).join(" ")} fill="none" stroke="#D9D9D9" strokeWidth="1" />
        ))}
        {stats.map((stat, i) => {
          const p = getPoint(safeMax, i);
          return stat.value === null
            ? <line key={i} x1={center} y1={center} x2={p.x} y2={p.y} stroke="#A6A6A6" strokeWidth="1.2" strokeDasharray="4 3" />
            : <line key={i} x1={center} y1={center} x2={p.x} y2={p.y} stroke="#D9D9D9" strokeWidth="1" />;
        })}
        {measuredPts.length >= 3 && (
          <polygon points={points} fill="#E9EDF4" fillOpacity="0.75" stroke="#1C2B4A" strokeWidth="2" />
        )}
        {measuredPts.length === 2 && (
          <polyline points={points} fill="none" stroke="#1C2B4A" strokeWidth="2" />
        )}
        {/* 그룹 평균(진회색 실선) → 자가 진단(회색 점선) 순으로 측정 폴리곤 위에 겹친다 */}
        {groupVals && renderOverlay(groupVals, '#7F7F7F', undefined, 'grp')}
        {selfVals && renderOverlay(selfVals, '#A6A6A6', '5 4', 'self')}
        {stats.map((stat, i) => {
          if (stat.value === null) {
            const p = getPoint(safeMax, i);
            return <circle key={i} cx={p.x} cy={p.y} r="4.5" fill="white" stroke="#A6A6A6" strokeWidth="1.5" strokeDasharray="2 2" />;
          }
          const p = getPoint(stat.value, i);
          return <circle key={i} cx={p.x} cy={p.y} r="4" fill="#1C2B4A" stroke="white" strokeWidth="2" />;
        })}
        {stats.map((stat, i) => {
          const pLabel = getPoint(6.8, i);
          const unmeasured = stat.value === null;
          return (
            <g key={i}>
              <text x={pLabel.x} y={pLabel.y - 8} textAnchor="middle" dominantBaseline="middle" fill={unmeasured ? '#A6A6A6' : '#000000'} fontSize="12" fontWeight="600">{stat.label}</text>
              <text x={pLabel.x} y={pLabel.y + 8} textAnchor="middle" dominantBaseline="middle" fill={unmeasured ? '#A6A6A6' : '#1C2B4A'} fontSize={unmeasured ? '11' : '13'} fontWeight="700">{unmeasured ? '미측정' : Number(stat.value).toFixed(1)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// ----------------------------------------------------------------------
// [SUB RADAR CHART - 세부 역량 스파이더맵]
// ----------------------------------------------------------------------
const SubRadarChart = ({ subScores, fallbackScore, maxScore }: { subScores: any, fallbackScore: number, maxScore: number }) => {
  const safeMax = maxScore || 5;
  // B: 미측정(null) 하위역량도 축으로 남기고 '빈 점 + 회색 점선'으로 그려 빈칸을 드러낸다
  //   (P0-1: 값은 0 이 아니라 미측정 - 다각형에는 넣지 않는다).
  const stats = Object.entries(subScores || {})
    .map(([label, score]) => ({ label, value: typeof score === 'number' ? score : null }));
  if (stats.length < 3) return null;  // 축이 3개 미만이면 레이더 생략

  // 넓은 캔버스(좌우 라벨 공간 확보) + 폭 100% 로 칸을 채우고 가운데 정렬.
  // 라벨은 위치에 따라 왼쪽·오른쪽·가운데로 정렬해 바깥쪽으로 뻗고, 긴 이름은 두 줄로 나눈다.
  const W = 480; const cx = W / 2; const cy = 0; const radius = 138;
  const angleStep = (Math.PI * 2) / stats.length;

  const getPoint = (value: number, index: number) => {
    const angle = index * angleStep - Math.PI / 2;
    const r = (value / safeMax) * radius;
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  };
  // 7자를 넘으면 괄호 앞이나 가운데 가까운 띄어쓰기에서 두 줄로
  const splitLabel = (t: string): string[] => {
    if (t.length <= 7) return [t];
    const paren = t.indexOf('(');
    if (paren > 0) return [t.slice(0, paren).trim(), t.slice(paren)];
    const spaces = [...t].map((c, k) => (c === ' ' ? k : -1)).filter((k) => k > 0);
    if (!spaces.length) return [t];
    const mid = spaces.reduce((a, b) => (Math.abs(b - t.length / 2) < Math.abs(a - t.length / 2) ? b : a));
    return [t.slice(0, mid), t.slice(mid + 1)];
  };

  const levels = Array.from({ length: safeMax }, (_, i) => i + 1).filter((_, i) => i === 0 || i === 2 || i === safeMax - 1);
  const measuredPts = stats
    .map((stat, i) => (stat.value === null ? null : getPoint(stat.value, i)))
    .filter((p): p is { x: number; y: number } => p !== null);
  const points = measuredPts.map(p => `${p.x},${p.y}`).join(" ");

  const lineH = 18;
  const labels = stats.map((stat, i) => {
    const angle = i * angleStep - Math.PI / 2;
    const cos = Math.cos(angle); const sin = Math.sin(angle);
    const lx = cx + (radius + 14) * cos;
    const ly = cy + (radius + 14) * sin;
    const anchor: 'start' | 'end' | 'middle' = cos > 0.25 ? 'start' : cos < -0.25 ? 'end' : 'middle';
    const lines = splitLabel(stat.label);
    const blockH = (lines.length + 1) * lineH;
    // 위쪽 축은 블록 아래가, 아래쪽 축은 블록 위가 꼭짓점에 오도록. 옆쪽은 가운데
    const top = sin < -0.6 ? ly - blockH : sin > 0.6 ? ly : ly - blockH / 2;
    return { lx, top, anchor, lines, blockH };
  });
  // 축 수에 따라 아래(또는 위)가 비므로, 실제로 그려지는 세로 범위에 맞춰 잘라 가운데에 오게 한다
  // (눈으로 볼 때 가운데가 되도록 그래프 전체를 12px 아래로: top-3)
  const outer = stats.map((_, i) => getPoint(safeMax, i).y);
  const pad = 8;
  const minY = Math.min(...outer, ...labels.map((l) => l.top)) - pad;
  const maxY = Math.max(...outer, ...labels.map((l) => l.top + l.blockH)) + pad;

  return (
    <div className="flex justify-center items-center w-full h-full">
      <svg viewBox={`0 ${minY} ${W} ${maxY - minY}`} className="relative top-3 block w-full max-w-[480px] h-auto mx-auto" role="img" aria-label="세부 역량 방사형 그래프">
        {levels.map((level) => (
          <polygon key={level} points={stats.map((_, i) => { const p = getPoint(level, i); return `${p.x},${p.y}`; }).join(" ")} fill="none" stroke="#D9D9D9" strokeWidth="1" />
        ))}
        {stats.map((stat, i) => {
          const p = getPoint(safeMax, i);
          return stat.value === null
            ? <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#A6A6A6" strokeWidth="1" strokeDasharray="3 3" />
            : <line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#D9D9D9" strokeWidth="1" />;
        })}
        {measuredPts.length >= 3 && (
          <polygon points={points} fill="#E9EDF4" fillOpacity="0.75" stroke="#1C2B4A" strokeWidth="2" />
        )}
        {measuredPts.length === 2 && (
          <polyline points={points} fill="none" stroke="#1C2B4A" strokeWidth="2" />
        )}
        {stats.map((stat, i) => {
          if (stat.value === null) {
            const p = getPoint(safeMax, i);
            return <circle key={i} cx={p.x} cy={p.y} r="4" fill="white" stroke="#A6A6A6" strokeWidth="1.2" strokeDasharray="2 2" />;
          }
          const p = getPoint(stat.value, i);
          return <circle key={i} cx={p.x} cy={p.y} r="4" fill="#1C2B4A" />;
        })}
        {stats.map((stat, i) => {
          const { lx, top, anchor, lines } = labels[i];
          const unmeasured = stat.value === null;
          return (
            <g key={i} textAnchor={anchor}>
              {lines.map((ln, k) => (
                <text key={k} x={lx} y={top + lineH * (k + 0.5)} dominantBaseline="middle" fill={unmeasured ? '#A6A6A6' : '#1C2B4A'} fontSize="14" fontWeight="600">{ln}</text>
              ))}
              <text x={lx} y={top + lineH * (lines.length + 0.5)} dominantBaseline="middle" fill={unmeasured ? '#A6A6A6' : '#2E4A85'} fontSize="14" fontWeight="700">{unmeasured ? '–' : Number(stat.value).toFixed(1)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};


// ----------------------------------------------------------------------
// [SCORE BREAKDOWN]
// ----------------------------------------------------------------------
const ScoreBreakdown = ({ breakdown, maxScore }: { breakdown: any, maxScore: number }) => {
  // P0-1: 미측정 대역량(final null)은 산출 근거를 표시하지 않는다.
  if (!breakdown || breakdown.final === null || breakdown.final === undefined) return null;
  const safeMax = maxScore || 5;
  // 항목별 스케일 분리: 각 막대는 '해당 항목의 실제 최대치' 기준으로 채워진다.
  // (예: STAR 깊이 +0.3 은 0.5 만점 기준 60% - 5.0 만점 기준이 아님)
  // → 숫자 범위와 시각적 비율의 인지 부조화 해소
  const fillRatio = (value: number, itemMax: number) =>
    Math.min(100, Math.max(0, (Math.abs(value) / itemMax) * 100));
  // (2026-12-10 P26-6) 5점 척도 리포트(산출 근거에 scale = 5): 영역 점수 = 하위역량 평균. 가점은 숫자 대신 '사례의 구체성' 으로만 보여 준다.
  const s5 = breakdown.scale === 5;
  const specificity: string | null = s5 ? (breakdown.specificity || specificityOf(breakdown.star_depth_bonus)) : null;
  const items: { label: string; value: number; max: number; color: string; prefix?: string }[] = s5 ? [
    // (2026-12-13 P27-0) 막대 옆 값은 영역 점수(final)와 같은 값을 쓴다 — 5점 척도에서 둘은 같은 수(영역 점수 = 하위역량 평균)인데,
    //   평균 원값(rubric_base, 소수 둘째 자리)을 화면에서 따로 반올림하면 3.25 가 3.3 으로, 백엔드가 반올림한 영역 점수는 3.2 로 갈렸다.
    { label: "하위역량 평균", value: breakdown.final, max: 5.0, color: "bg-fm-accent" },
  ] : [
    { label: "행동 지표 평가", value: breakdown.rubric_base, max: 4.0, color: "bg-fm-accent" },
    { label: "STAR 깊이",  value: breakdown.star_depth_bonus, max: 0.5, color: "bg-fm-accent", prefix: "+" },
  ];
  // (2026-11-06 P4-7) 확신도는 점수에 들어가지 않는다 — 막대 대신 "AI 판정 확신도 ★★☆" 라벨만. 백엔드 confidence_label 이 없으면 adj 로 별을 센다.
  const confStars: number = typeof breakdown.confidence_stars === 'number'
    ? breakdown.confidence_stars
    : (Number(breakdown.confidence_adj ?? 0) >= 0.3 ? 3 : Number(breakdown.confidence_adj ?? 0) >= 0 ? 2 : 1);
  const confLabel: string = breakdown.confidence_label || `AI 판정 확신도 ${'★'.repeat(confStars)}${'☆'.repeat(3 - confStars)}`;
  return (
    <div className="print:break-inside-avoid mt-3 p-5 bg-fm-paper-soft rounded-lg border border-fm-gray-100">
      <div className="space-y-3">
        {items.map((item, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="text-xs font-semibold text-fm-gray-500 w-20 shrink-0">{item.label}</span>
            <div className="flex-1 h-1.5 bg-fm-paper-mute rounded-full overflow-hidden">
              <div className={`h-full rounded-full ${item.color}`} style={{ width: `${fillRatio(item.value, item.max)}%` }} />
            </div>
            <span className="text-xs font-bold tabular-nums text-fm-ink w-10 text-right">
              {item.prefix}{Number(item.value).toFixed(1)}
            </span>
          </div>
        ))}
        {s5 && specificity && (
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-fm-gray-500 w-20 shrink-0">사례의 구체성</span>
            <span className="text-xs font-bold text-fm-ink">{specificity}</span>
          </div>
        )}
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-fm-ink tracking-wide" aria-label={confLabel}>{confLabel}</span>
        </div>
        <div className="flex justify-between items-baseline pt-3 border-t border-fm-gray-100 mt-2">
          <span className="fm-eyebrow text-fm-gray-500">Final Score</span>
          <span className="text-xl fm-report-fig">{Number(breakdown.final).toFixed(1)} <span className="text-xs text-fm-gray-500">/ {safeMax.toFixed(1)}</span></span>
        </div>
      </div>
      {/* 주석(Footnote): 각 산출 항목의 의미 - 막대는 항목별 최대치 기준 비율 */}
      {s5 ? (
      <div className="mt-4 pt-3 border-t border-fm-gray-100 space-y-1.5">
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">하위역량 평균</span> : 이 영역에 속한 하위역량 점수(1.0~5.0)의 평균입니다. 영역 점수는 이 평균입니다.
        </p>
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">사례의 구체성</span> : 답변에 상황·행동·결과가 얼마나 구체적으로 담겼는지를 높음·보통·낮음으로 표시합니다. 점수에는 반영되지 않습니다.
        </p>
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">AI 판정 확신도</span> : AI가 근거를 얼마나 일관되게 판정했는지를 별(★ 1~3)로 표시합니다. 점수에는 반영되지 않습니다.
        </p>
      </div>
      ) : (
      <div className="mt-4 pt-3 border-t border-fm-gray-100 space-y-1.5">
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">행동 지표 평가</span> : 진단을 통해 분석한 해당 역량의 발현이 행동으로 증명된 정도를 나타냅니다. (점수 범위 : 1.0~4.0)
        </p>
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">STAR 깊이</span> : 답변의 구조적 완성도에 따라 부여되는 가점을 나타냅니다. (최대 +0.5)
        </p>
        <p className="text-[13px] text-fm-gray-500 leading-relaxed">
          <span className="font-semibold text-fm-ink">AI 판정 확신도</span> : AI가 근거를 얼마나 일관되게 판정했는지를 별(★ 1~3)로 표시합니다. 점수에는 반영되지 않습니다.
        </p>
        <p className="text-[13px] text-fm-gray-300 leading-relaxed pt-1">
          ※ 각 막대는 5.0 만점이 아닌 해당 항목의 최대치를 기준으로 표시됩니다.
        </p>
      </div>
      )}
    </div>
  );
};

// ----------------------------------------------------------------------
// [REASONING PROCESS] - SAR 심층 평가 + 실제 대화 발췌문 + Gap Analysis
//  (기준 매핑(Rubric)·어조 분석(Tone)은 고객 혼란 방지를 위해 리포트에서 제거,
//   대신 SAR 분석 바로 아래에 평가 근거인 실제 대화 발췌문을 통합)
// ----------------------------------------------------------------------
// gapAnalysis 방어 정규화: 배열/문자열화된 배열("['a','b']")이 내려와도
// 대괄호·따옴표 노출 없이 자연스러운 줄글로 변환
const normalizeGapText = (g: any): string => {
  if (!g) return "";
  if (Array.isArray(g)) return g.filter(Boolean).map(String).join(" ");
  if (typeof g === "string") {
    const s = g.trim();
    if (s.startsWith("[") && s.endsWith("]")) {
      try {
        const arr = JSON.parse(s.replace(/'/g, '"'));
        if (Array.isArray(arr)) return arr.filter(Boolean).map(String).join(" ");
      } catch { /* 파싱 실패 시 원문 유지 */ }
    }
    return s;
  }
  return String(g);
};

const ReasoningProcess = ({ reasoning, gapAnalysis, evidenceList }: { reasoning: any, gapAnalysis?: any, evidenceList?: string[] }) => {
  if (!reasoning) return null;
  const gapText = normalizeGapText(gapAnalysis);

  // 미니멀리즘: 다색 파스텔 배경 대신 선(좌측 굵은 보더)과 타이포그래피로 위계 구분
  const steps = [
    { key: "1_situation", label: "상황 (Situation)" },
    { key: "2_action",    label: "행동 (Action)" },
    { key: "3_result",    label: "결과 (Result)" },
  ];

  // 신규 포맷: 각 단계가 {description, evidence[]} 객체 (S/A/R ↔ 발췌문 1:1 매칭)
  // 구 포맷(문자열)은 하단의 통합 발췌문 섹션으로 폴백
  const isLegacyFormat = typeof reasoning["1_situation"] === "string";
  const getStep = (key: string) => {
    const raw = reasoning[key];
    if (!raw) return null;
    if (typeof raw === "string") return { description: raw, evidence: [] as string[] };
    // (2026-11-06 P6-3) quotes_display: 같은 인용이 다른 칸에 이미 나왔으면 "(위 사례와 동일) …" — 백엔드가 만든다. 없으면 quotes → evidence 폴백
    const ev = (raw.quotes_display || raw.quotes || raw.evidence || []) as string[];
    return { description: raw.description || "", evidence: ev };
  };

  return (
    <div className="print:break-inside-avoid">
      <div className="mb-6 pb-4 border-b border-fm-gray-100">
        <div className="fm-eyebrow">Evidence</div>
        <h4 className="mt-1.5 text-lg font-bold text-fm-ink">심층 평가 근거</h4>
      </div>

      {/* SAR 세로 1열 - 각 블록 바로 아래에 매칭 발췌문 즉시 렌더
          [역량 블록 2 전용 페이지] 텍스트 확대(text-base)·줄간격 확장(leading-loose)으로
          A4 한 페이지를 텍스트만으로 시원하게 채우는 구성 */}
      <div className="space-y-6 mb-6">
        {steps.map((item) => {
          const step = getStep(item.key);
          if (!step || !step.description) return null;
          return (
            <div key={item.key} data-pdf-break="1" className="print:break-inside-avoid p-6 rounded-lg border border-fm-gray-100 bg-fm-paper-soft">
              <span className="block fm-eyebrow mb-3">
                {item.label}
              </span>
              <p className="text-base text-fm-ink font-light leading-[1.9]">{step.description}</p>
              {step.evidence.length > 0 && (
                <div className="mt-4 rounded-md bg-fm-paper border border-fm-gray-100 p-4 space-y-2.5">
                  <span className="flex items-center gap-1.5 fm-eyebrow text-fm-gray-500">
                    <span className="inline-block h-3 w-0.5 rounded-sm bg-fm-accent" />
                    관련 대화 발췌
                  </span>
                  {step.evidence.map((ev: string, i: number) => (
                    <p key={i} className="text-fm-gray-500 text-sm italic leading-relaxed border-l-2 border-fm-gray-100 pl-3">&ldquo;{ev}&rdquo;</p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* (구버전 리포트 전용) 통합 발췌문 - 신규 포맷은 단계별로 렌더되므로 생략 */}
      {isLegacyFormat && evidenceList && evidenceList.length > 0 && (
        <div className="pt-4 border-t border-fm-gray-100 mb-4">
          <h5 className="fm-eyebrow text-fm-gray-500 mb-3">실제 대화 발췌문</h5>
          <div className="space-y-3">
            {evidenceList.map((ev: string, i: number) => (
              <p key={i} className="text-fm-gray-500 text-sm italic border-l-2 border-fm-gray-100 pl-4 py-1">"{ev}"</p>
            ))}
          </div>
        </div>
      )}

      {/* Gap Analysis - 구분선 + 제목 + 텍스트 */}
      {gapText && (
        <div className="pt-5 border-t border-fm-gray-100">
          <h5 className="fm-eyebrow mb-2">Gap Analysis</h5>
          <p className="text-base text-fm-ink font-light leading-[1.9]">{gapText}</p>
        </div>
      )}
    </div>
  );
};

// ----------------------------------------------------------------------
// [SUB SCORES TABLE] - 하위 지표 점수 테이블
// ----------------------------------------------------------------------
const SubScoresTable = ({ subScores, subLedger, totalScore, maxScore, scale5Caption }: { subScores: any, subLedger?: any, totalScore: number, maxScore: number, scale5Caption?: string }) => {
  if (!subScores || Object.keys(subScores).length === 0) return null;

  const safeMax = maxScore || 5;
  const entries = Object.entries(subScores) as [string, number | null][];
  // P0-1: 측정된 하위역량만 min/max 계산 (미측정은 상태별로 표기)
  const nums = entries
    .map(([, v]) => v)
    .filter((v): v is number => typeof v === 'number');
  const max = nums.length ? Math.max(...nums) : 0;
  const min = nums.length ? Math.min(...nums) : 0;

  // 🧭 T3 2-tier + 게이트 상태. 표시 우선순위:
  //   gate_status='pending'(검증 미완료, 도구 상태) > status(대상자 응답 상태:
  //   측정 / 근거미확보 / 미탐색). 셋은 서로 다른 의미다.
  //   G: not_explored = 원장엔 대상으로 잡혔지만 앵커 질문이 실제로 전달되지 않음(미탐색).
  const dispStateOf = (label: string): 'measured' | 'gate_pending' | 'evidence_missing' | 'unexplored' | 'not_explored' => {
    const row = subLedger?.[label];
    if (row?.gate_status === 'pending') return 'gate_pending';
    const st = row?.status;
    if (st === 'measured' || st === 'evidence_missing' || st === 'unexplored' || st === 'not_explored') return st;
    return 'unexplored'; // ledger 없으면 보수적으로 미탐색
  };

  const unconfirmedN = Object.values((subLedger || {}) as Record<string, { unconfirmed?: boolean }>).filter((r) => r?.unconfirmed).length;
  // (2026-12-02 P20-1) 0.5 단위로 채점한 리포트(백엔드 FM_HALF_LEVEL=1)는 하위역량 행에 upper_partial 칸이 있다 — 그때만 0.5 단위 안내를 보여 준다.
  const halfLevel = Object.values((subLedger || {}) as Record<string, object>).some((r) => !!r && 'upper_partial' in r);
  return (
    // A4 한 페이지를 채우는 여유로운 구성: 세로 간격 대폭 확대 + 역량명 폰트 상향
    <div className="mt-4 space-y-6">
      {/* (2026-12-10 P26-6) 5점 척도 리포트는 새 척도 안내(scale5Caption)를, 그 밖의 리포트는 종전 문구를 그대로 쓴다 */}
      <p className="fm-caption">{scale5Caption ? scale5Caption : halfLevel
        ? '하위역량은 행동 지표 Lv.1~4 를 점수 1.0~4.0 으로, 0.5 단위로 표시합니다. 윗 단계의 행동이 일부 확인되면 0.5 를 더하고 Lv.3+ 처럼 적습니다'
        : '하위역량은 행동 지표 Lv.1~4 를 점수 1.0~4.0 으로 표시합니다'}{unconfirmedN ? ` · 사례 미확인 ${unconfirmedN}건은 1.0 으로 기록` : ''}.</p>
      {entries.map(([label, score]) => {
        const row = subLedger?.[label];
        // (2026-11-02 P2-3) 근거 미확보 칸은 1.0 으로 기록되고 '사례 미확인' 으로 표시한다(빈칸 없음).
        if (row?.unconfirmed) {
          return (
            <div key={label} className="flex items-center gap-4">
              <span className="text-[15px] font-semibold min-w-[150px] flex-shrink-0 break-keep text-fm-gray-500">{label}</span>
              <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-fm-paper-mute">
                <div className="h-full rounded-full bg-fm-gray-300" style={{ width: `${(1.0 / safeMax) * 100}%` }} />
              </div>
              <span className="text-right w-36 inline-flex justify-end items-center gap-2" title={row.unconfirmed_text || '사례가 확인되지 않아 최저 수준(1.0)으로 기록했습니다.'}>
                <span className="rounded-md border border-fm-gray-100 bg-fm-paper-mute px-2 py-0.5 text-[11px] font-semibold text-fm-gray-500 cursor-help">사례 미확인</span>
                <span className="text-sm fm-report-fig text-fm-gray-500">1.0</span>
              </span>
            </div>
          );
        }
        const scored = typeof score === 'number';
        const ds = scored ? 'measured' : dispStateOf(label);
        const measured = ds === 'measured' && scored;
        const lvl: string | null = row?.level_label || null;
        const isHigh = measured && score === max;
        const isLow  = measured && score === min;
        const isEvMissing = ds === 'evidence_missing';
        const isPending   = ds === 'gate_pending';
        // 검증 미완료(네이비 틴트): 도구 상태. 근거 미확보(회색): 대상자 응답 상태.
        const stLabel = isPending ? '검증 미완료' : isEvMissing ? '근거 미확보' : '미탐색';
        const stTip = isPending
          ? '역량 판정 검증(레벨 게이트)이 완료되지 않아 점수를 보류했습니다. 대상자 역량과 무관한 도구 상태입니다 - 재생성 시 해소됩니다.'
          : isEvMissing
          ? '질문은 드렸으나 구체 사례가 확인되지 않아 점수를 산출하지 않았습니다.'
          : ds === 'not_explored'
          ? '이번 진단에서 이 하위역량에 대한 질문이 실제로 전달되지 않아 다루지 못했습니다(미탐색). 근거 미확보와 다릅니다.'
          : '이 하위역량은 이번 진단에서 다루지 않았습니다(미탐색).';
        // 측정 = ink, 검증 미완료(도구 상태) = 네이비, 근거 미확보·미탐색 = 보조 회색
        const labelColor = measured ? 'text-fm-ink' : isPending ? 'text-fm-accent' : isEvMissing ? 'text-fm-gray-500' : 'text-fm-gray-300';
        // 상태 배지: 검증 미완료만 네이비 틴트, 나머지는 회색 칩
        const valColor = isPending ? 'border-fm-accent-tint bg-fm-accent-tint text-fm-accent' : isEvMissing ? 'border-fm-gray-100 bg-fm-paper-mute text-fm-gray-500' : 'border-fm-gray-100 bg-fm-paper-mute text-fm-gray-500';
        return (
          <div key={label} className="flex items-center gap-4">
            <span className={`text-[15px] font-semibold min-w-[150px] flex-shrink-0 break-keep ${labelColor}`}>{label}</span>
            <div className={`flex-1 h-2.5 rounded-full overflow-hidden ${measured ? 'bg-fm-paper-mute' : 'border border-dashed border-fm-gray-300'}`}>
              {measured && (
                <div
                  className={`h-full rounded-full transition-all duration-500 ${isHigh ? 'bg-fm-accent' : isLow ? 'bg-fm-blue-mid' : 'bg-fm-accent'}`}
                  style={{ width: `${((score as number) / safeMax) * 100}%` }}
                />
              )}
            </div>
            <span
              title={measured ? undefined : stTip}
              className={`text-right ${measured ? `w-14 text-lg fm-report-fig ${isHigh ? 'text-fm-accent' : isLow ? 'text-fm-gray-500' : 'text-fm-ink'}` : `w-24 inline-flex justify-end`}`}>
              {measured ? Number(score).toFixed(1) : <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold cursor-help ${valColor}`}>{stLabel}</span>}
            </span>
            {/* (2026-11-02 P2-2) 레벨 라벨 — 점수 옆에 */}
            {measured && lvl && <span className="fm-chip mute flex-shrink-0" style={{ height: 22, fontSize: 11 }}>{lvl}</span>}
          </div>
        );
      })}
    </div>
  );
};

// ----------------------------------------------------------------------
// [MAIN REPORT CONTENT]
// ----------------------------------------------------------------------
function ReportContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const sessionId = searchParams.get('session_id');

  const [report, setReport] = useState<any>(null);
  const [statusMsg, setStatusMsg] = useState("데이터 분석 중...");
  const [canRetry, setCanRetry] = useState(false);  // item4: 지연/실패 재시도
  // (2026-10-22 P0) 분석 실패 3회 확정: '준비 중' 반복 대신 운영자 알림 안내로 종료(자동 재시도 없음)
  const [failedFinal, setFailedFinal] = useState<{ errorId?: string } | null>(null);
  const [retryCount, setRetryCount] = useState(0);  // B: 재시도 상한(3)
  // item6: 서버가 분석 중이면 진행 단계(라벨·경과)를 보여준다.
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const _MAX_POLLS = 30;   // 2초 × 30 = 60초 (분석 중 대기 상한)
  const _MAX_RETRY = 3;
  // 기본 상태 '항상 펼침(Always Expanded)': 리포트 진입 즉시 5개 역량 상세가
  // 모두 열려 있어야 인쇄·PDF 저장 시 내용 누락 없이 전체가 출력된다.
  const [openDetail, setOpenDetail] = useState<string | null>("ALL");
  // (2026-11-02 P2-B) PDF 저장 진행 표시 + 완료 토스트
  const [pdfBusy, setPdfBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [competencyLabels, setCompetencyLabels] = useState<Record<string, string>>({});
  const [subCompetencies, setSubCompetencies] = useState<Record<string, string[]>>({});
  const [maxScore, setMaxScore] = useState<number>(5.0);
  const [frameworkCompetencies, setFrameworkCompetencies] = useState<FrameworkCompetency[]>([]);

  const reportRef = useRef<HTMLDivElement>(null);

  // 등장 효과: 종합 점수 → 대역량 점수(레이더와 같은 값)가 1~5 를 돌다 멈추고, 멈춘 뒤 막대가 채워진다.
  const compScoreTargets: Array<number | null> = frameworkCompetencies.map((c) => {
    const raw = report?.radar_chart?.[c.name] ?? report?.radar_chart?.[c.key];
    return typeof raw === 'number' ? raw : null;
  });
  const totalTarget: Array<number | null> = [typeof report?.total_score === 'number' ? report.total_score : null];
  const totalRoll = useRollingScores(report ? totalTarget : [], { delay: 150, duration: 1800, loops: 3 });
  const compRoll = useRollingScores(report ? compScoreTargets : [], { delay: 450, duration: 1700, stagger: 160, loops: 2 });
  const rolledByName: Record<string, number | null> = Object.fromEntries(
    frameworkCompetencies.map((c, i) => [c.name, compRoll.values[i] ?? null]),
  );
  // 미리보기용 예시 데이터: /report?...&demo=compare (조직 비교 · 추천 교육이 비어 있을 때만 예시로 채움)
  const compareDemo = searchParams.get('demo') === 'compare';
  const courseIsDemo = !report?.course_recommendation && compareDemo;
  const courseRec = report?.course_recommendation || (courseIsDemo ? DEMO_COURSE_RECOMMENDATION : null);

  useEffect(() => {
    if (!sessionId) return setStatusMsg("세션 정보가 없습니다.");
    // (2026-11-06 P5) 관리자 '고객 화면 보기': URL 조각 #vt= 의 1회용 토큰을 세션 전용 열람 토큰으로 바꾸고 주소창에서 즉시 지운다(조각은 서버로 가지 않는다)
    const vt = (() => { const m = window.location.hash.match(/(?:^#|&)vt=([^&]+)/); return m ? decodeURIComponent(m[1]) : null; })();
    if (vt) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      exchangeViewToken(sessionId, vt).then((ok) => {
        if (ok) loadReport();
        else { setStatusMsg("열람 링크가 만료되었거나 이미 사용되었습니다. 관리자 콘솔에서 [고객 화면 보기]를 다시 눌러 주세요."); setCanRetry(false); }
      });
      return;
    }
    loadReport();
  }, [sessionId]);

  useEffect(() => {
    Promise.all([
      getKeyToNameMap(),
      getSubCompetenciesMap(),
      fetchFramework(),
    ]).then(([labels, subs, framework]) => {
      setCompetencyLabels(labels);
      setSubCompetencies(subs);
      setMaxScore(framework.scoring.max_score);
      setFrameworkCompetencies(framework.competencies);
    }).catch((err) => {
      console.error("Failed to load framework:", err);
    });
  }, []);

  // B: 리포트 부재 404의 두 상황을 구분한다.
  //   · analyzing → 기다리면 나옴 → 계속 폴링(상한 60초).
  //   · degraded  → 기다려도 안 나옴 → 폴링 중단 + 재시도 유도.
  //   재시도 상한 3(크레딧 소진처럼 즉시 회복 안 되는 원인의 무한 재시도 방지).
  const loadReport = async (attempt = 0) => {
    try {
      const res = await apiClient.get(`/reports/${sessionId}`);
      setReport(res.data);
    } catch (err: any) {
      const st = err.response?.status;
      const status = err.response?.data?.detail?.analysis_status;
      if (st === 401 || st === 403) {
        if (getViewerToken(sessionId) || window.sessionStorage.getItem('fm_report_viewer')) {
          // (P5) 열람 토큰 만료(30분)·권한 밖 → 첫 화면으로 튕기지 않고 안내
          setStatusMsg("열람 시간이 끝났거나 권한이 없는 리포트입니다. 관리자 콘솔에서 [고객 화면 보기]를 다시 눌러 주세요.");
          setCanRetry(false);
          return;
        }
        if (adminTokenFromCookie()) {
          // (2026-11-06) 관리자가 '고객 화면 보기'로 연 탭: 관리자 토큰 재시도까지 실패(권한 밖 고객사·만료) → 첫 화면으로 튕기지 않고 안내
          setStatusMsg("관리자 권한으로 열 수 없는 리포트입니다. 관리자 콘솔에 다시 로그인한 뒤 '고객 화면 보기'를 눌러 주세요.");
          setCanRetry(false);
          return;
        }
        if (st === 401) {
          // (2026-11-03 파일럿 준비) 참여자 토큰 없음·만료 → 첫 화면에서 다시 접속
          router.replace('/');
          return;
        }
      }
      if (st === 404 && status === "failed") {
        // (2026-10-22 P0) 서버가 3회 실패를 확정하고 운영자에게 알림. 더 이상 폴링·자동 재시도하지 않는다.
        setFailedFinal({ errorId: err.response?.data?.detail?.error_id });
        setStatusMsg("리포트 생성에 문제가 있어 운영자에게 알렸습니다. 대화 내용은 저장되어 있습니다.");
        setCanRetry(false);
      } else if (st === 404 && status === "degraded") {
        // 오염: 기다려도 안 나옴 → 폴링 중단, 재시도 유도.
        setStatusMsg("리포트 생성이 일시적으로 실패했습니다. 다시 시도해 주세요. (대화 내용은 저장되어 있어 이어서 진행할 수 있습니다)");
        setCanRetry(true);
      } else if (st === 404) {
        // item6: 서버 진행 상태로 분기 - 분석(수 분)이 실제로 돌고 있으면 60초
        //   상한과 무관하게 계속 기다린다(상한에 걸려 '지연 → 재시도'로 같은
        //   분석을 한 번 더 돌리던 문제). 상태가 없으면(시작 전·서버 재시작)
        //   기존처럼 60초 폴링 후 재시도 유도.
        const p = sessionId ? await fetchAnalysisProgress(sessionId) : null;
        setProgress(p);
        if (p?.stage === 'failed') {
          setStatusMsg("리포트 생성 중 오류가 발생했습니다. 다시 시도해 주세요. (대화 내용은 저장되어 있어 이어서 진행할 수 있습니다)");
          setCanRetry(true);
        } else if (isProgressRunning(p)) {
          setStatusMsg("AI가 정밀 분석 중입니다...");
          setTimeout(() => loadReport(attempt), 2000);
        } else if (attempt < _MAX_POLLS) {
          setStatusMsg("AI가 정밀 분석 중입니다...");
          setTimeout(() => loadReport(attempt + 1), 2000);
        } else {
          setStatusMsg("리포트 생성이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
          setCanRetry(true);
        }
      } else {
        setStatusMsg("오류가 발생했습니다. 다시 시도해주세요.");
        setCanRetry(true);
      }
    }
  };

  // B: 재시도 = 재분석(analyze) 트리거 후 폴링. 상한 초과 시 안내로 전환.
  const handleRetry = async () => {
    if (retryCount >= _MAX_RETRY) {
      setStatusMsg("잠시 후 다시 시도해 주세요. 대화 내용은 저장되어 있어 이어서 진행할 수 있습니다.");
      return;  // 버튼은 비활성 유지
    }
    setRetryCount((c) => c + 1);
    setCanRetry(false);
    setStatusMsg("AI가 다시 분석 중입니다...");
    setProgress(null);
    // item6: 분석 완료(수 분)를 기다리지 않고 바로 폴링 - 폴링이 진행 단계를
    //   보여주고, 끝나면 리포트를 띄운다. 실패는 서버 진행 상태(failed)나
    //   degraded 마커로 폴링이 판정한다. 409(이미 분석 중)도 폴링으로 합류.
    let finalFailed = false;
    apiClient.post(`/reports/${sessionId}/analyze`)
      .catch((e: any) => {
        // (2026-10-22 P0) 503 + analysis_status=failed → 폴링으로 넘어가지 않고 바로 종료 안내
        if (e?.response?.status === 503 && e?.response?.data?.detail?.analysis_status === "failed") {
          finalFailed = true;
          setFailedFinal({ errorId: e.response.data.detail.error_id });
          setStatusMsg("리포트 생성에 문제가 있어 운영자에게 알렸습니다. 대화 내용은 저장되어 있습니다.");
          setCanRetry(false);
        }
        /* 그 외는 폴링이 상태를 다시 판정 */
      });
    setTimeout(() => { if (!finalFailed) loadReport(0); }, 1500);
  };

  const handleDownloadPDF = async () => {
    if (!reportRef.current || pdfBusy) return;
    setPdfBusy(true);
    const _t0 = performance.now();
    // 등장 효과가 진행 중이어도 PDF 는 마무리된 상태로: 즉시 최종 값으로 맞추고 두 프레임 기다린다
    finishReportMotion();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // (2026-11-02 P2-B) 캡처에서 뺄 요소는 '제거'가 아니라 '숨김'으로 — 제거하면 복제 문서의 배치가 밀려 단일 캡처의 좌표가 어긋난다
    const ignored = Array.from(reportRef.current.querySelectorAll<HTMLElement>('[data-html2canvas-ignore]'));
    ignored.forEach((el) => { el.removeAttribute('data-html2canvas-ignore'); el.dataset.fmPdfHidden = '1'; el.style.visibility = 'hidden'; });
    try {
      // 블록 단위 독립 캡처(Block-by-Block Capture):
      // 거대 캔버스를 297mm 씩 기계적으로 자르던 방식은 중간 잘림·억지 여백을
      // 유발하므로 폐기. 문서에 배치된 '.pdf-page-block' 래퍼들을 각각 독립
      // 캡처해 1블록 = 1페이지(A4)로 담는다 → 페이지 경계가 항상 블록 경계.
      // 페이지 채우기(Flow Packing): 리포트를 의미 단위(.pdf-unit)로 나눠 각각 캡처한 뒤,
      // A4 폭에 맞춰 위에서부터 차곡차곡 쌓는다. 남은 공간에 다음 단위가 들어가지 않으면
      // 새 페이지로 넘긴다. 한 단위가 한 장보다 크면 그 단위만 비율을 유지한 채 축소한다.
      // → 페이지 중간에서 잘리지 않으면서, 예전처럼 반쪽씩 비는 페이지가 생기지 않는다.
      const units = Array.from(reportRef.current.querySelectorAll<HTMLElement>('.pdf-unit'))
        .filter((el) => el.offsetParent !== null && !el.parentElement?.closest('.pdf-unit'));
      if (units.length === 0) {
        throw new Error('pdf-unit 요소를 찾을 수 없습니다.');
      }

      const pdf = new jsPDF('p', 'mm', 'a4');
      const pageWidth = 210;
      const pageHeight = 297;
      const margin = 10;
      const gap = 4;
      const contentWidth = pageWidth - margin * 2;
      const maxHeight = pageHeight - margin * 2;
      let y = margin;
      let pageHasContent = false;

      // 1) 모든 단위를 먼저 캡처(제목 줄은 다음 단위와 같은 페이지에 붙이기 위해 높이를 미리 안다)
      reportRef.current.classList.add('fm-pdf-capturing');
      // breaks: 이 단위를 나눠도 되는 지점(단위 위쪽에서의 mm). 평가 근거의 상황·행동·결과 사이
      const shots: { canvas: HTMLCanvasElement; w: number; h: number; keepNext: boolean; group: string; breaks: number[] }[] = [];
      try {
        // (2026-11-02 P2-B) 단일 캡처 경로(선택): 리포트를 한 번만 캡처하고 단위별 좌표로 잘라 쓴다. 기본은 단위별 캡처(아래 주석의 실측 참고).
        const rootBox = reportRef.current.getBoundingClientRect();
        let rootCanvas: HTMLCanvasElement | null = null;
        const CAPTURE_SCALE = (window as unknown as { __fmPdfScale?: number }).__fmPdfScale || 2;   // 측정용 오버라이드(window.__fmPdfScale)
        // 실측(헤드리스 Chrome, 15단위): 단위별 캡처 7.6~8.0초 vs 단일 캡처 7.4~7.7초, 같은 탭에서 두 번째부터는 1.0초 — 시간은 캡처 횟수가 아니라
        //   첫 실행의 폰트·이미지 적재에 들어간다. 단일 캡처는 좌표 어긋남 위험 대비 이득이 작아 기본은 예전 방식, window.__fmPdfSingle=true 로만 켠다.
        if (rootBox.height * CAPTURE_SCALE < 30000 && (window as unknown as { __fmPdfSingle?: boolean }).__fmPdfSingle === true) {
          try {
            rootCanvas = await html2canvas(reportRef.current, { scale: CAPTURE_SCALE, backgroundColor: '#ffffff', useCORS: true, logging: false } as any);
          } catch { rootCanvas = null; }
        }
        // (2026-11-12 P11b-9) 캡처 폭 고정 — 창 크기와 무관하게 같은 쪽수가 나오게 한다.
        //   종전에는 지금 창의 배치를 그대로 찍어서, 창이 좁으면(767px 이하 한 단 배치) 글자가 상대적으로 커지고 단위가 길어져 쪽이 늘었다
        //   (11/12 운영: 캡처 폭 712px → 27쪽, 976px 일 때 19~20쪽 · 1쪽에 표지 두 칸만 · 제목만 있는 쪽).
        //   html2canvas 는 문서를 복제해 windowWidth 폭의 가상 창에서 다시 배치한다 — 1280px 창에서 리포트 본문(.fm-wrap-narrow: 최대 1120 − 여백 72×2)은 976px.
        //   나눌 지점(data-pdf-break)과 단위 높이도 복제본에서 잰다(지금 창의 좌표는 배치가 달라 쓸 수 없다).
        const PDF_CAPTURE_WINDOW_WIDTH = 1280;
        for (const unit of units) {
          let canvas: HTMLCanvasElement;
          let cloneHeight = 0;
          let cloneBreakTops: number[] | null = null;
          const ubox = unit.getBoundingClientRect();
          if (rootCanvas) {
            const k = rootCanvas.width / rootBox.width;
            const sx = Math.max(0, Math.round((ubox.left - rootBox.left) * k));
            const sy = Math.max(0, Math.round((ubox.top - rootBox.top) * k));
            const sw = Math.min(rootCanvas.width - sx, Math.round(ubox.width * k));
            const sh = Math.min(rootCanvas.height - sy, Math.round(ubox.height * k));
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, sw); canvas.height = Math.max(1, sh);
            canvas.getContext('2d')!.drawImage(rootCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
          } else {
            canvas = await html2canvas(unit, {
              scale: CAPTURE_SCALE, backgroundColor: '#ffffff', useCORS: true, logging: false,
              windowWidth: PDF_CAPTURE_WINDOW_WIDTH, windowHeight: Math.max(window.innerHeight, 900),
              onclone: (_doc: Document, el: HTMLElement) => {
                // (2026-12-09 P25) 복제본 그래프 크기 되돌리기 — 높이·나눌 지점을 재기 전에 먼저 한다.
                resetClonedSvgBox(el);
                const cb = el.getBoundingClientRect();
                cloneHeight = cb.height;
                cloneBreakTops = Array.from(el.querySelectorAll<HTMLElement>('[data-pdf-break]')).map((b) => b.getBoundingClientRect().top - cb.top);
              },
            } as any);
          }
          if (canvas.width === 0 || canvas.height === 0) continue;
          let w = contentWidth;
          let h = (canvas.height * contentWidth) / canvas.width;
          const box = unit.getBoundingClientRect();
          const mmPerPx = h / (cloneHeight || box.height);
          // 블록 위쪽 12px(블록 사이 여백의 가운데)에서 자른다 — 복제본(고정 폭 배치)에서 잰 위치를 쓴다. 단일 캡처 경로는 지금 창의 좌표 그대로
          const breakTops: number[] = cloneBreakTops
            ?? Array.from(unit.querySelectorAll<HTMLElement>('[data-pdf-break]')).map((el) => el.getBoundingClientRect().top - box.top);
          const breaks = breakTops
            .map((top) => (top - 12) * mmPerPx)
            .filter((b) => b > 0 && b < h - 20)
            // 첫 블록 앞에서는 자르지 않는다(제목이 혼자 남지 않게)
            .slice(1);
          if (h > maxHeight && breaks.length === 0) { w = contentWidth * (maxHeight / h); h = maxHeight; }
          shots.push({ canvas, w, h, keepNext: unit.dataset.pdfKeepNext === '1', group: unit.dataset.pdfGroup || '', breaks });
        }
      } finally {
        reportRef.current.classList.remove('fm-pdf-capturing');
      }

      // 2) 같은 그룹(역량 상세 + 평가 근거)은 한 덩어리로 묶는다. 한 장을 넘으면 줄이지 않고
      //    (폭은 모든 페이지 동일) 단위별로 풀어서 이어 쌓는다.
      const grouped: { parts: typeof shots; h: number; keepNext: boolean }[] = [];
      for (const sh of shots) {
        const last = grouped[grouped.length - 1];
        // 같은 그룹이거나, 바로 앞이 '다음과 붙여 둘' 섹션 제목이면 한 덩어리로 합친다
        if (last && ((sh.group && last.parts[last.parts.length - 1].group === sh.group) || last.keepNext)) {
          last.parts.push(sh);
          last.keepNext = sh.keepNext;
        } else {
          grouped.push({ parts: [sh], h: 0, keepNext: sh.keepNext });
        }
      }
      const items: typeof grouped = [];
      for (const it of grouped) {
        const total = it.parts.reduce((a, p) => a + p.h, 0) + gap * (it.parts.length - 1);
        if (total <= maxHeight || it.parts.length === 1) {
          items.push({ ...it, h: total });
        } else {
          // 한 장을 넘는 덩어리: 단위별로 풀어 이어 쌓는다(평가 근거는 남은 공간부터 블록 단위로 채움)
          it.parts.forEach((p, j) => {
            const isLast = j === it.parts.length - 1;
            items.push({ parts: [p], h: p.h, keepNext: isLast ? it.keepNext : false });
          });
        }
      }

      // 캡처 이미지의 [from, to] mm 구간을 현재 위치에 싣는다
      const place = (p: (typeof shots)[number], from: number, to: number) => {
        const k = p.canvas.height / p.h;
        const sy = Math.round(from * k);
        const sh = Math.max(1, Math.round(to * k) - sy);
        let src = p.canvas;
        if (sy > 0 || sh < p.canvas.height) {
          src = document.createElement('canvas');
          src.width = p.canvas.width;
          src.height = sh;
          src.getContext('2d')!.drawImage(p.canvas, 0, sy, p.canvas.width, sh, 0, 0, p.canvas.width, sh);
        }
        pdf.addImage(src.toDataURL('image/jpeg', 0.85), 'JPEG', margin + (contentWidth - p.w) / 2, y, p.w, to - from);
        y += to - from + gap;
      };
      const newPage = () => { pdf.addPage(); y = margin; pageHasContent = false; };

      // 3) 위에서부터 차곡차곡. 남은 공간에 안 들어가면 새 페이지.
      //    keepNext(섹션 제목)는 다음 덩어리 일부까지 함께 들어갈 공간이 없으면 같이 다음 페이지로.
      //    나눌 지점이 있는 단위(평가 근거)는 남은 공간에 들어가는 블록까지 싣고 나머지는 다음 페이지로.
      items.forEach((it, i) => {
        const next = items[i + 1];
        // 다음 덩어리가 나눌 수 있는 단위면 첫 조각만큼만 함께 들어가면 된다
        const nextHead = next ? (next.parts.length === 1 && next.parts[0].breaks.length ? next.parts[0].breaks[0] : Math.min(next.h, maxHeight / 3)) : 0;
        const need = it.keepNext && next ? it.h + gap + nextHead : it.h;
        const only = it.parts.length === 1 ? it.parts[0] : null;
        if (only && only.breaks.length && y + it.h > pageHeight - margin) {
          let from = 0;
          while (from < only.h) {
            const room = pageHeight - margin - y;
            if (only.h - from <= room) { place(only, from, only.h); break; }
            const cut = only.breaks.filter((b) => b > from && b - from <= room).pop();
            if (cut === undefined) {
              if (!pageHasContent) { place(only, from, only.h); break; } // 블록 하나가 한 장보다 큰 경우
              newPage();
              continue;
            }
            place(only, from, cut);
            from = cut;
            newPage();
          }
          pageHasContent = true;
          return;
        }
        if (pageHasContent && y + need > pageHeight - margin) newPage();
        for (const p of it.parts) place(p, 0, p.h);
        pageHasContent = true;
      });

      pdf.save('Leadership_Report.pdf');
      const secs = ((performance.now() - _t0) / 1000).toFixed(1);
      setToast(`PDF 저장이 완료되었습니다 (${secs}초)`);
      setTimeout(() => setToast(null), 3500);
    } catch (error) {
      console.error('PDF 생성 실패:', error);
      setToast('PDF 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      setTimeout(() => setToast(null), 4000);
    } finally {
      ignored.forEach((el) => { el.setAttribute('data-html2canvas-ignore', 'true'); el.style.visibility = ''; delete el.dataset.fmPdfHidden; });
      setPdfBusy(false);
    }
  };

  if (!report) {
    return (
      <div className="fm-app fm-report">
        <ParticipantHeader step={6} />
        <div className="fm-report-wait fm-wrap-narrow">
          {!canRetry && !failedFinal && !isProgressRunning(progress) && (
            <div className="fm-report-spinner" aria-hidden="true"></div>
          )}
          <div className="fm-eyebrow">Leadership Diagnosis Report</div>
          <h2 className={`mt-3 text-base font-semibold mb-2 break-keep ${canRetry ? 'text-fm-ink' : 'text-fm-ink-body'}`}>{statusMsg}</h2>
          {/* A-4: 서버가 분석 중이면 챕터별 단계표(✓/분석 중…/대기) + 종합 */}
          {!canRetry && isProgressRunning(progress) && progress && (
            <div className="mt-3 flex flex-col items-center gap-2">
              <AnalysisChecklist progress={progress} estimate={null} />
              <p className="fm-caption">이 화면을 닫지 말고 기다려 주세요.</p>
            </div>
          )}
          {failedFinal && (
            <p className="fm-caption mt-3">
              운영자가 확인 후 안내드립니다.{failedFinal.errorId ? ` 문의 번호 ${failedFinal.errorId}` : ''}
            </p>
          )}
          {/* (2026-10-23 파일럿 전 1) 재로그인한 완주 리더는 여기로 온다. 실패 확정·재시도 소진이면 새 진단 길을 연다. */}
          {(failedFinal || (canRetry && retryCount >= _MAX_RETRY)) && (
            <button type="button" onClick={() => router.push('/start?new=1')} className="fm-btn secondary sm mt-3">
              새 진단을 시작하시겠어요?
            </button>
          )}
          {canRetry && !failedFinal && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={retryCount >= _MAX_RETRY}
              className="fm-btn sm mt-4">
              {retryCount >= _MAX_RETRY ? '잠시 후 다시 시도' : '다시 시도'}
            </button>
          )}
        </div>
      </div>
    );
  }

  const detailsData = report.details ?? {};

  // (2026-12-10 P26-6) 5점 척도 리포트에만 백엔드가 scale_info 를 내려 준다 — 없으면(옛 리포트) 아래 화면은 글자까지 종전과 같다.
  const scaleInfo: ScaleInfo | null = report.scale_info ?? null;
  const scale5 = isScale5(scaleInfo);
  const svWords = SELF_VIEW_WORDS;   // (P27-0 · P27-1 · P27-2) 02 절 낱말 — 두 척도 모두 '자가 진단'·'심층 진단'
  // H6: 가짜 인적사항 금지 - 이름은 실제 참가자명, 없으면 중립 호칭 '리더'.
  const displayName = !report.user_name || report.user_name === "Leader" || report.user_name === "User"
                      ? "리더"
                      : report.user_name;

  // H6: 응답자 정보는 백엔드(/reports/{sid} → participant)에서 온 값만 표시하고,
  //   없는 항목은 칸 자체를 숨긴다(소속/부서/직급 하드코딩 제거).
  const participant = report.participant ?? {};
  const respondentRows: Array<{ label: string; value: string }> = [
    participant.company_name ? { label: '소속', value: String(participant.company_name) } : null,
    participant.group_code ? { label: '그룹 코드', value: String(participant.group_code) } : null,
    participant.email ? { label: '이메일', value: String(participant.email) } : null,
    { label: '진단일', value: String(report.created_at || new Date().toISOString().slice(0, 10)) },
  ].filter((r): r is { label: string; value: string } => r !== null);

  // IDP - 있으면 번호 01/02/03, 없으면 04 추천 교육으로 잇는 한 줄(자가진단 제출 여부와 무관하게 표시)
  const renderIdp = () => (
Array.isArray(report.idp) && report.idp.length > 0 ? (
                  <div className="print:break-inside-avoid mt-4 fm-card">
                    <p className="fm-eyebrow">Individual Development Plan</p>
                    <h3 className="mt-1 text-lg font-bold text-fm-ink mb-5">개인 발전 계획 (IDP)</h3>
                    <div className="divide-y divide-fm-gray-100">
                      {report.idp.map((item: string, idx: number) => (
                        <div key={idx} className="flex gap-4 py-4 first:pt-0 last:pb-0">
                          <span className="fm-eyebrow shrink-0 pt-1 tabular-nums">{String(idx + 1).padStart(2, '0')}</span>
                          <p className="text-fm-ink text-[15px] font-light leading-[1.8] break-keep">{item}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="mt-5 px-1 text-sm font-light text-fm-gray-500 break-keep">구체적인 다음 걸음은 04 추천 교육에서 이어집니다.</p>
                )
  );

  return (
    <main className="fm-app fm-report">
      {/* 상단 헤더 - 인쇄물(print:hidden, ParticipantHeader 기본)·PDF 캡처(data-html2canvas-ignore)에서 제외 */}
      <div data-html2canvas-ignore="true">
        <ParticipantHeader
          step={6}
          right={
            <>
              <span className="user">{displayName} 님</span>
              <span className="sep" />
              <button type="button" onClick={() => window.print()} className="fm-btn sm secondary">인쇄</button>
              <button type="button" onClick={handleDownloadPDF} disabled={pdfBusy} aria-busy={pdfBusy} className="fm-btn sm">
                {pdfBusy ? <><span className="fm-pdf-spin" aria-hidden="true" />PDF 생성 중…</> : <>
                  PDF 저장
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.5v8M4.5 7l3.5 3.5L11.5 7M3 13.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </>}
              </button>
            </>
          }
        />
      </div>
      {toast && (
        <div role="status" aria-live="polite" className="fm-report-toast" data-html2canvas-ignore="true">{toast}</div>
      )}
      <div data-html2canvas-ignore="true" className="fm-wrap-narrow print:hidden">
        <ParticipantMobileStep step={6} className="fm-report-mstep" />
      </div>

      <div ref={reportRef} className="fm-wrap-narrow fm-report-body">

        {/* ══ [PDF 페이지 1] 타이틀 & 응답자 정보 & 3단 대시보드 ══ */}
        <div className="print:break-after-page">

        {/* ── [섹션 1] 타이틀 & 아키타입 & 응답자 정보 - 샘플 타이틀 블록(눈썹 + 제목 + 메타 / 아키타입 카드) ── */}
        <section className="print-section fm-report-title pdf-unit">
          <div className="min-w-0">
            <div className="fm-eyebrow">Leadership Diagnosis Report</div>
            <h1 className="break-keep">{displayName} 님의 리더십 역량 심층 분석 리포트</h1>
            {/* 응답자 정보 - 제목 아래 한 줄 메타 */}
            <div className="meta fm-caption">
              {respondentRows.map((row) => (
                <span key={row.label} className="break-all">{row.label} {row.value}</span>
              ))}
            </div>
          </div>

        </section>

        {/* (2026-11-02 P2-3) 사례 미확인 ≥ 6: 대화에서 확인되지 않은 칸이 많다는 안내(1.0 기록, 약점 단정 아님) */}
        {report.coverage?.unconfirmed_banner && (
          <div className="print:break-inside-avoid mb-6 rounded-lg border border-fm-gray-100 bg-fm-paper-soft p-5">
            <div className="flex items-start gap-3">
              <span className="text-fm-ink text-lg font-bold">i</span>
              <div>
                <p className="text-sm font-bold text-fm-ink">사례 미확인 {report.coverage.unconfirmed_total}건</p>
                <p className="mt-1 text-xs text-fm-ink-body leading-relaxed">
                  26개 하위역량 중 {report.coverage.unconfirmed_total}개는 대화에서 구체적인 사례가 확인되지 않아 최저 수준(1.0)으로 기록했습니다.
                  이는 <b>해당 역량이 낮다는 판정이 아니라 확인되지 않았다는 기록</b>입니다. 역량별 상세에서 '사례 미확인' 표시를 확인할 수 있습니다.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 🚧 T-A fail-closed: 레벨 게이트 검증 미완료 경고 (상단). 도구 상태이며
            대상자 역량과 무관 - 재생성 시 해소. 조용한 fail-open 을 막는 신호. */}
        {report.coverage?.gate_incomplete && (
          <div className="print:break-inside-avoid mb-6 rounded-lg border border-fm-gray-100 bg-fm-accent-tint p-5">
            <div className="flex items-start gap-3">
              <span className="text-fm-accent text-lg font-bold">⚠</span>
              <div>
                <p className="text-sm font-bold text-fm-accent">역량 판정 검증 미완료 {report.coverage.gate_pending}건</p>
                <p className="mt-1 text-xs text-fm-ink-body leading-relaxed">
                  일부 하위역량의 레벨 판정 검증(레벨 게이트)이 완료되지 않아 해당 항목의 점수를 보류했습니다.
                  이는 <b>도구 처리 상태</b>이며 대상자의 역량 수준과 무관합니다. 잠시 후 리포트를 재생성하면 해소됩니다.
                </p>
              </div>
            </div>
          </div>
        )}

        {(() => {
          /* B(2026-09-29): 종합 점수는 항상 보인다. composite_mode(과거 리포트는
             composite_shown)로 '정식/참고치'만 구분 - 숨기지 않는다. */
          const cov = report.coverage;
          const official = cov ? (cov.composite_mode ? cov.composite_mode === 'official' : !!cov.composite_shown) : true;
          const measuredCnt = cov?.measured_total ?? cov?.measured ?? 0;
          const hasScore = typeof report.total_score === 'number' && (!cov || measuredCnt > 0);
          // (2026-12-16 P29-2) 사례로 확인한 하위역량 수 = 점수가 있는 칸 - 사례 미확인 칸. 미확인 수가 없는 예전 리포트는 측정 수만 적는다.
          const covTotal = cov?.total ?? 26;
          const unconfirmedCnt: number | null = typeof cov?.unconfirmed_total === 'number' ? cov.unconfirmed_total : null;
          const confirmedCnt = unconfirmedCnt === null ? null : Math.max(0, (cov?.measured ?? measuredCnt) - unconfirmedCnt);
          const confirmedText = confirmedCnt === null ? null
            : confirmedCnt >= covTotal ? `${covTotal}개 하위역량 모두 사례 확인`
            : `${covTotal}개 하위역량 중 ${confirmedCnt}개 사례 확인`;
          const note = cov?.composite_note || confirmedText
            || `${covTotal}개 지표 중 ${measuredCnt}개 확인`;
          return (
            <>
              {/* ── 핵심 지표: 같은 너비 두 칸 - 종합 점수(단계의 뜻) · 리더십 아키타입(핵심 키워드) (2026-12-16 P29-2) ── */}
              {(() => {
                const kws: string[] = (report.top_keywords || [])
                  .map((k: string | { keyword?: string }) => (typeof k === 'string' ? k : k?.keyword ?? '')).filter(Boolean).slice(0, 5);
                return (
                  <section className="print-section fm-report-kpis pdf-unit" aria-label="핵심 지표">
                    <div className="fm-card fm-report-kpi print:break-inside-avoid">
                      <div className="kk">종합 점수</div>
                      <div className={`v fm-report-fig ${official ? '' : 'ref'}`}>
                        {hasScore ? Number(totalRoll.values[0] ?? report.total_score).toFixed(1) : '—'}<small>/ {maxScore.toFixed(1)}</small>
                      </div>
                      {/* (2026-12-10 P26-6) 5점 척도 리포트: 단계의 뜻 한 줄(내림한 단계 기준) */}
                      {scale5 && hasScore && scaleInfo?.overall && (
                        <div className="lv"><b>{scaleInfo.overall.label}</b><span className="break-keep">{scaleInfo.overall.meaning}</span></div>
                      )}
                      <div className="cap fm-caption break-keep">
                        <span>{scale5 ? s5Caption(scaleInfo, 'overall') : '측정된 역량의 심층 평가 평균 · 행동 지표 4.0 만점 + 가점(STAR 완성도) 최대 0.5'}</span>
                        {confirmedText
                          ? <span>{confirmedText}{unconfirmedCnt ? ` · 미확인 ${unconfirmedCnt}건은 1.0으로 계산` : ''}</span>
                          : cov && typeof cov.measured === 'number' && <span>{cov.measured}/{cov.total} 하위역량 측정</span>}
                        {!official && <span><span className="fm-chip tint">{cov?.composite_badge || '참고치'}</span></span>}
                      </div>
                    </div>
                    {report.archetype && (
                      <aside className="fm-card fm-report-kpi fm-report-arch print:break-inside-avoid">
                        <div className="kk">리더십 아키타입</div>
                        <h2 className="break-keep">{report.archetype.name}</h2>
                        <p className="break-keep">{report.archetype.description}</p>
                        {kws.length > 0 && (
                          <div className="kw">
                            <div className="kw-t">핵심 키워드</div>
                            <div className="kw-l">{kws.map((k) => <span key={k} className="fm-chip">{k}</span>)}</div>
                          </div>
                        )}
                      </aside>
                    )}
                  </section>
                );
              })()}

              {/* 01 OVERALL SUMMARY - 역량 밸런스 · 대역량별 점수 · 종합 피드백 · 키워드 */}
              {/* ── [섹션 2] 대시보드 - 좌: 역량 밸런스 레이더 / 우: 대역량별 점수 ── */}
              <div className="pdf-unit">
              <SectionHead no="01" en="Overview" ko="종합 요약" className="fm-report-sec" />
              <div className="print-section fm-report-ov mb-6">
                {/* B: 레이더도 항상 표시 - 미측정 역량은 빈 점·회색 점선으로 빈칸을 드러낸다. */}
                <div className="fm-card print:break-inside-avoid">
                  <div className="cap-head">
                    <div>
                      <div className="fm-eyebrow">Competency balance</div>
                      <h3>역량 밸런스</h3>
                    </div>
                    <span className="fm-caption">{maxScore.toFixed(1)} 만점</span>
                  </div>
                  <div className="w-full flex-1 min-h-[220px]">
                    <RadarChart
                      data={report.radar_chart}
                      competencies={frameworkCompetencies}
                      maxScore={maxScore}
                      selfScores={report.self_assessment?.scores ?? null}
                      groupAverages={report.group_comparison?.available ? (report.group_comparison.averages ?? null) : null}
                      displayData={rolledByName}
                    />
                  </div>
                  {/* 범례 - 실선: 심층 진단 / 점선: 자가 진단 / (조건부) 진회색 실선: 그룹 평균 */}
                  <div className="fm-report-legend">
                    <span>
                      <svg width="26" height="10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" stroke="#1C2B4A" strokeWidth="2" /></svg>
                      {svWords.measured}
                    </span>
                    {report.self_assessment?.scores && (
                      <span>
                        <svg width="26" height="10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" stroke="#A6A6A6" strokeWidth="1.6" strokeDasharray="5 4" /></svg>
                        {svWords.self}
                      </span>
                    )}
                    {report.group_comparison?.available && report.group_comparison.averages && (
                      <span>
                        <svg width="26" height="10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" stroke="#7F7F7F" strokeWidth="1.6" /></svg>
                        {report.group_comparison.label || '그룹 평균'}
                      </span>
                    )}
                  </div>
                </div>

                {/* 대역량 5개 점수 막대 - 레이더와 같은 값(report.radar_chart). 계산 없음. */}
                <div className="fm-card fm-report-scores print:break-inside-avoid">
                  <div className="cap-head">
                    <div>
                      <div className="fm-eyebrow">Scores</div>
                      <h3>대역량별 점수</h3>
                    </div>
                    {hasScore && <span className="fm-caption">종합 {Number(report.total_score).toFixed(1)}</span>}
                  </div>
                  {frameworkCompetencies.length > 0 && (
                    <div>
                      {frameworkCompetencies.map((c, ci) => {
                        const raw = report.radar_chart?.[c.name] ?? report.radar_chart?.[c.key];
                        const v = typeof raw === 'number' ? raw : null;
                        const shownV = compRoll.values[ci] ?? v;   // 굴러가는 표시 값
                        const settled = compRoll.done[ci] ?? false;  // 숫자가 멈춘 뒤에 막대를 채운다
                        return (
                          <div key={c.key} className="srow">
                            <div className="top">
                              <span className={`nm break-keep ${v === null ? 'off' : ''}`}>{c.name}</span>
                              <span
                                title={v === null ? '이번 세션에서 확인되지 않은 영역입니다(미측정).' : undefined}
                                className={`fm-report-fig ${v === null ? 'off' : ''}`}>
                                {v === null ? '—' : Number(shownV).toFixed(1)}<small>/{(maxScore || 5).toFixed(1)}</small>
                              </span>
                            </div>
                            {c.description && <div className="d fm-caption break-keep">{c.description}</div>}
                            <div className={`fm-bar ${v === null ? 'fm-report-bar-off' : ''}`}>
                              {v !== null && (
                                <i className="fm-report-fill" style={{ width: settled ? `${Math.min(100, Math.max(0, (v / (maxScore || 5)) * 100))}%` : '0%' }} />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 맨 아래 한 줄 - 확인된 지표 수(백엔드 composite_note 우선). */}
                  {cov && (
                    <p className="fm-caption mt-5 break-keep">{note}</p>
                  )}
                </div>
              </div>
              </div>
            </>
          );
        })()}

        {/* 조직 내 위치 비교 - 전체 평균 한 줄(2026-10-23: 팀·본부는 필드가 생기면). 데이터가 없으면 안내만(가짜 숫자 금지).
            demo=compare 일 때만 '예시 데이터' 로 채운 미리보기. */}
        {(() => {
          const names = frameworkCompetencies.map((c) => c.name);
          const { levels, demo } = buildCompareLevels(report, names, compareDemo);
          const mine: Record<string, number | null> = Object.fromEntries(frameworkCompetencies.map((c) => {
            const raw = report.radar_chart?.[c.name] ?? report.radar_chart?.[c.key];
            return [c.name, typeof raw === 'number' ? raw : null];
          }));
          return (
            <div className="print-section mb-6 pdf-unit">
              <OrgCompare competencies={frameworkCompetencies} myScores={mine} maxScore={maxScore} levels={levels} demo={demo} />
            </div>
          );
        })()}

        {/* ── [섹션 3] 종합 피드백 & 키워드 - 요구사항: 점수/차트/피드백/
              키워드를 여백 없이 '단일 1페이지'에 모두 압축. 별도 페이지 블록을
              해제하고 상단 대시보드와 같은 pdf-page-block 안에 병합한다. ── */}
        <div className="print-section mb-4">
          {/* 종합 피드백 - 전체 너비 */}
          <div className="fm-card mb-4 pdf-unit">
            <p className="fm-eyebrow">Summary</p>
            <h3 className="mt-1 text-lg font-bold text-fm-ink mb-4">종합 피드백</h3>
            <p className="text-fm-ink text-base font-light leading-[1.9] break-keep">
              {report.summary || report.feedback_summary || "종합 피드백이 없습니다."}
            </p>
          </div>
          {/* 핵심 키워드 - {keyword, meaning} 구조 (구버전 문자열 배열도 호환) */}
          <div className="print:break-inside-avoid fm-card pdf-unit">
            <p className="fm-eyebrow">Keywords</p>
            <h3 className="mt-1 text-lg font-bold text-fm-ink mb-5">핵심 키워드</h3>
            {/* 2단 격자 카드 - 상단 배지(키워드) + 하단 설명 */}
            <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-4">
              {(report.top_keywords || []).map((kw: any, i: number) => {
                const keyword = typeof kw === 'string' ? kw : kw?.keyword;
                const meaning = typeof kw === 'object' ? kw?.meaning : null;
                if (!keyword) return null;
                return (
                  <div key={i} className="print:break-inside-avoid p-5 bg-fm-paper-soft rounded-lg border border-fm-gray-100">
                    <span className="inline-block px-3 py-1 rounded-md bg-fm-accent text-white text-[13px] font-semibold tracking-wide mb-3">
                      {keyword}
                    </span>
                    {meaning && (
                      <p className="text-sm text-fm-gray-500 leading-relaxed break-keep">{meaning}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        </div>
        {/* ══ [PDF 페이지 1] 끝 - 점수·차트·피드백·키워드 1페이지 압축 ══ */}

        {/* ══ [PDF 페이지 2] 자가 진단 · 심층 진단 비교 & IDP ══ */}
        {/* ── [섹션 4] 자가진단 비교(Self View) & IDP - 문구·차이·해석은 전부 백엔드 값 그대로 ── */}
        <div className="print:break-after-page print-section mb-16 pdf-unit">
          <SectionHead no="02" en="Self View & Discovery" ko={svWords.title} className="fm-report-sec" />
          {(() => {
            const sv = report.self_view;
            // 자가진단 미제출: 섹션 전체를 안내 한 줄 카드로.
            if (sv && sv.submitted === false) {
              return (
                <>
                  <div className="fm-card">
                    <p className="text-[15px] font-light leading-[1.8] text-fm-gray-500 break-keep">{sv.message}</p>
                  </div>
                  {renderIdp()}
                </>
              );
            }
            const rows: SelfViewRow[] = Array.isArray(sv?.rows) ? sv.rows : [];
            const num = (v: unknown) => (typeof v === 'number' ? v.toFixed(1) : '—');
            // 차이 표기: 부호 포함(+2.0 / −1.1). 값 자체는 백엔드 diff 그대로.
            const diffText = (d: unknown) => (typeof d === 'number' ? `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d).toFixed(1)}` : '—');
            const badgeCls = (kind: string) =>
              kind === 'self_higher' || kind === 'self_lower'
                ? 'border-fm-gray-100 bg-fm-accent-tint text-fm-accent'
                : kind === 'reference'   // 참고치 챕터: 수치는 보이되 단정하지 않음 - 네이비 점선
                ? 'border-dashed border-fm-gray-100 bg-fm-paper text-fm-accent'
                : kind === 'unmeasured'
                ? 'border-dashed border-fm-gray-300 bg-fm-paper text-fm-gray-300'
                : 'border-fm-gray-100 bg-fm-paper-soft text-fm-gray-500';
            const diffBadge = (row: SelfViewRow) => (
              <span className={`inline-block min-w-[52px] rounded-md border px-2 py-0.5 text-center text-xs font-semibold tabular-nums ${badgeCls(row.kind)}`}>{diffText(row.diff)}</span>
            );
            return (
              <>
                {rows.length > 0 && (
                  <div className="fm-card fm-report-flush">
                    {/* 표(768px 초과·인쇄) */}
                    <table className="hidden lg:table print:table w-full text-left">
                      <thead>
                        <tr className="border-b border-fm-gray-100 bg-fm-paper-soft text-xs font-semibold text-fm-gray-500">
                          <th className="px-7 py-3.5 font-semibold w-[13%]">영역</th>
                          <th className="px-3 py-3.5 font-semibold text-right w-[14%] whitespace-nowrap">{svWords.self}</th>
                          <th className="px-3 py-3.5 font-semibold text-right w-[15%] whitespace-nowrap">{svWords.measured}</th>
                          <th className="px-3 py-3.5 font-semibold text-center w-[11%]">차이</th>
                          <th className="px-7 py-3.5 font-semibold">해석</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-fm-gray-100">
                        {rows.map((row) => (
                          <tr key={row.key}>
                            <td className="px-7 py-4 text-[15px] font-semibold text-fm-ink whitespace-nowrap">{row.name}</td>
                            <td className="px-3 py-4 text-right text-lg fm-report-fig text-fm-gray-500">{num(row.self)}</td>
                            <td className={`px-3 py-4 text-right text-lg tabular-nums ${typeof row.measured === 'number' ? 'fm-report-fig text-fm-ink' : 'font-light text-fm-gray-300'}`}>{num(row.measured)}</td>
                            <td className="px-3 py-4 text-center">{diffBadge(row)}</td>
                            <td className={`px-7 py-4 text-sm font-light leading-relaxed break-keep ${row.kind === 'unmeasured' ? 'text-fm-gray-300' : row.kind === 'reference' ? 'text-fm-accent' : 'text-fm-ink'}`}>{row.interpretation}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {/* 카드 목록(1024px 미만) - 좁은 화면에서 표가 깨지지 않게 접는다 */}
                    <div className="lg:hidden print:hidden divide-y divide-fm-gray-100">
                      {rows.map((row) => (
                        <div key={row.key} className="p-5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[15px] font-semibold text-fm-ink">{row.name}</span>
                            <span className="inline-flex items-center gap-2 text-[11px] text-fm-gray-500">차이 {diffBadge(row)}</span>
                          </div>
                          <div className="mt-3 grid grid-cols-2 gap-3">
                            <div className="rounded-md bg-fm-paper-soft px-4 py-3">
                              <div className="text-[11px] text-fm-gray-500">{svWords.self}</div>
                              <div className="mt-0.5 text-xl fm-report-fig text-fm-gray-500">{num(row.self)}</div>
                            </div>
                            <div className="rounded-md bg-fm-paper-soft px-4 py-3">
                              <div className="text-[11px] text-fm-gray-500">{svWords.measured}</div>
                              <div className={`mt-0.5 text-xl tabular-nums ${typeof row.measured === 'number' ? 'fm-report-fig text-fm-ink' : 'font-light text-fm-gray-300'}`}>{num(row.measured)}</div>
                            </div>
                          </div>
                          <p className={`mt-3 text-sm font-light leading-relaxed break-keep ${row.kind === 'unmeasured' ? 'text-fm-gray-300' : row.kind === 'reference' ? 'text-fm-accent' : 'text-fm-ink'}`}>{row.interpretation}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 요약 한 단락 - 백엔드 self_view.summary */}
                {sv?.summary && (
                  <div className="mt-4 fm-card">
                    <p className="fm-eyebrow mb-3">Discovery</p>
                    <p className="text-fm-ink text-base font-light leading-[1.9] break-keep">{sv.summary}</p>
                  </div>
                )}

                {renderIdp()}
              </>
            );
          })()}
        </div>

        {/* ── [섹션 5] 역량별 심층 진단 ── */}
        <div className="space-y-4">
          {/* 03 COMPETENCY DEEP DIVE */}
          <div className="fm-report-sec fm-report-sec-row pdf-unit" data-pdf-keep-next="1">
            <SectionHead no="03" en="Competency Deep Dive" ko="역량별 상세" className="flex-1" />
            <button type="button" onClick={() => setOpenDetail(openDetail === "ALL" ? null : "ALL")}
              data-html2canvas-ignore="true"
              className="print:hidden fm-btn sm secondary">
              {openDetail === "ALL" ? "전체 닫기" : "전체 펼치기"}
            </button>
          </div>

          {Object.entries(detailsData).map(([key, value]: any, idx) => {
            const label          = competencyLabels[key] || key;
            const score          = typeof value === 'object' ? value.score : value;
            const measured       = score !== null && score !== undefined;  // P0-1
            const isReference    = typeof value === 'object' ? value.is_reference : false;
            const comment        = typeof value === 'object' ? value.comment : "상세 분석 내용이 없습니다.";
            const evidenceList   = typeof value === 'object' && Array.isArray(value.evidence_list) ? value.evidence_list : [];
            const reasoning      = typeof value === 'object' ? value.reasoning_process : null;
            const scoreBreakdown = typeof value === 'object' ? value.score_breakdown : null;
            const strengthPoint  = typeof value === 'object' ? value.strength_point : null;
            const growthPoint    = typeof value === 'object' ? value.growth_point : null;
            const gapAnalysis    = typeof value === 'object' ? value.gap_analysis : null;
            const aiSubScores    = typeof value === 'object' ? value.sub_scores : null;
            const aiSubLedger    = typeof value === 'object' ? value.sub_ledger : null;

            const hasValidSubScores = aiSubScores && Object.keys(aiSubScores).length > 0;
            const defaultSubLabels  = subCompetencies[key] || [];
            const subScores = hasValidSubScores
              ? aiSubScores
              : defaultSubLabels.reduce((acc: any, curr: string) => ({ ...acc, [curr]: score }), {});

            const isOpen = openDetail === "ALL" || openDetail === key;

            return (
              <React.Fragment key={idx}>

                {/* ① [역량 블록 1: 요약 및 차트] 헤더 + 코치 피드백 + 세부 역량 + 산출 근거 */}
                <div data-pdf-group={`comp-${idx}`} className={`pdf-unit print:break-after-page print-section print:break-inside-avoid fm-card fm-report-flush transition-colors duration-300 overflow-hidden ${isOpen ? '' : 'hover:border-fm-gray-300'}`}>

                  {/* 헤더 - 샘플 .dhead(번호 + 제목·요약 + 점수 + 펼침 화살표) */}
                  <button type="button" onClick={() => setOpenDetail(isOpen && openDetail !== "ALL" ? null : key)}
                    className="fm-report-dhead">
                    <span className="fm-num">{String(idx + 1).padStart(2, '0')}</span>
                    <span className="ttl">
                      <span className="h">
                        {label}
                        {measured && isReference && (
                          <span className="fm-chip tint ml-2 align-middle">참고치</span>
                        )}
                      </span>
                      {/* 역량 요약 설명 */}
                      <span className={`sum break-keep ${measured ? '' : 'off'}`}>
                        {/* F: 측정 0 역량엔 평가 문장을 쓰지 않는다(과거 리포트 포함). */}
                        {measured ? (strengthPoint || <span className="fm-click-hint">역량 상세 분석 클릭</span>) : "이번 세션에서 확인되지 않았습니다."}
                      </span>
                    </span>
                    <span className="score">
                      {measured
                        ? <>
                            {typeof value === 'object' && value.level_label && <span className="lvl">{value.level_label}</span>}
                            <span className="fm-report-fig">{Number(score).toFixed(1)}</span><span className="fm-caption">/{maxScore.toFixed(1)}</span>
                            <span className="fm-caption sub">{scale5 ? s5Caption(scaleInfo, 'area') : '행동 지표 4.0 만점 + 가점'}</span>
                          </>
                        : <span className="fm-chip mute">미측정</span>}
                    </span>
                    <ChevronIcon className={`chev transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* C-2: measured 0 대역량은 상세 분석을 렌더링하지 않고
                      '이번 세션 미확인'으로만 표기 (근거 없는 분석 오해 방지). */}
                  {isOpen && !measured && (
                    <div className="px-6 md:px-8 pb-8 border-t border-fm-gray-100 pt-6">
                      <p className="text-sm text-fm-gray-500">
                        이 역량은 이번 세션에서 확인되지 않았습니다. 다음 세션에서 이어서 살펴봅니다.
                      </p>
                    </div>
                  )}

                  {/* 펼침 Part 1: 2x2 그리드 (measured 대역량만) */}
                  {isOpen && measured && (
                    <div className="px-6 md:px-8 pb-8 border-t border-fm-gray-100 pt-6 bg-fm-paper-soft">
                      <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-4">

                        {/* 좌상: 코치 피드백 */}
                        <div className="print:break-inside-avoid fm-card fm-report-inner">
                          <p className="fm-eyebrow">Coach Feedback</p>
                          <h4 className="mt-1 text-base font-bold text-fm-ink mb-3 pb-3 border-b border-fm-gray-100">코치 피드백</h4>
                          <p className="text-fm-ink text-[15px] font-light leading-[1.8] break-keep">{comment}</p>
                        </div>

                        {/* 우상: 강점 & 개선 필요점 - 좌측 '코치 피드백'과 시각적 무게감 균형 */}
                        <div className="print:break-inside-avoid fm-card fm-report-inner">
                          <p className="fm-eyebrow">Strength &amp; Growth</p>
                          <h4 className="mt-1 text-base font-bold text-fm-ink mb-3 pb-3 border-b border-fm-gray-100">강점 &amp; 개선 필요점</h4>
                          <div className="space-y-3">
                            {strengthPoint && (
                              <div className="flex gap-3 items-start p-4 bg-fm-paper-soft rounded-md border border-fm-gray-100 border-l-2 border-l-fm-accent">
                                <span className="text-fm-accent text-sm font-bold shrink-0 mt-0.5 w-8">강점</span>
                                <p className="text-[15px] text-fm-ink font-light leading-[1.8] break-keep">{strengthPoint}</p>
                              </div>
                            )}
                            {growthPoint && (
                              <div className="flex gap-3 items-start p-4 bg-fm-paper-soft rounded-md border border-fm-gray-100 border-l-2 border-l-fm-ink">
                                <span className="text-fm-ink text-sm font-bold shrink-0 mt-0.5 w-8">개선</span>
                                <p className="text-[15px] text-fm-ink font-light leading-[1.8] break-keep">{growthPoint}</p>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 하단(전폭): 세부 역량 분석 - 좌: 방사형 차트 / 우: 가로 막대
                            2단 그리드로 시각적 균형, 그 아래 '점수 산출 근거' 통합 */}
                        <div className="print:break-inside-avoid fm-card fm-report-inner md:col-span-2 print:col-span-full print:w-full">
                          <div className="mb-3 pb-3 border-b border-fm-gray-100">
                            <p className="fm-eyebrow">Sub-competencies</p>
                            <h4 className="mt-1 text-base font-bold text-fm-ink">세부 역량 분석</h4>
                          </div>
                          {/* 좌: 방사형(Radar) / 우: 가로 막대 - order 로 배치 확정 */}
                          <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] print:grid-cols-[1.15fr_1fr] gap-6 items-center">
                            <div className="w-full flex justify-center lg:order-1">
                              <SubRadarChart subScores={subScores} fallbackScore={Number(score)} maxScore={maxScore} />
                            </div>
                            <div className="w-full lg:order-2">
                              <SubScoresTable subScores={subScores} subLedger={aiSubLedger} totalScore={Number(score)} maxScore={maxScore} scale5Caption={scale5 ? s5Caption(scaleInfo, 'sub') : undefined} />
                            </div>
                          </div>

                          {/* 점수 산출 근거 - 세부 역량 분석 영역 바로 아래 */}
                          <div className="mt-6 pt-5 border-t border-fm-gray-100">
                            <p className="fm-eyebrow">Score Breakdown</p>
                            <h4 className="mt-1 text-base font-bold text-fm-ink">점수 산출 근거</h4>
                            <ScoreBreakdown breakdown={scoreBreakdown} maxScore={maxScore} />
                          </div>
                        </div>

                      </div>
                    </div>
                  )}
                </div>

                {/* ② [역량 블록 2: 심층 평가 근거] - measured 대역량만(C-2) */}
                {isOpen && measured && (
                  <div data-pdf-group={`comp-${idx}`} className="pdf-unit print:break-after-page print-section print:break-inside-avoid fm-card fm-report-flush overflow-hidden mt-3">
                    <div className="px-6 md:px-8 py-7">
                      <ReasoningProcess reasoning={reasoning} gapAnalysis={gapAnalysis} evidenceList={evidenceList} />
                    </div>
                  </div>
                )}

              </React.Fragment>
            );
          })}
        </div>

        {/* ── [섹션 6] 04 다음 단계 - 분석을 마친 뒤 강화·개선 필요 역량과 그 이유, 이어서 들을 추천 교육 ── */}
        <div className="mt-14">
          <div className="pdf-unit" data-pdf-keep-next="1">
            <SectionHead no="04" en="Next Step" ko="강화·개선 역량과 추천 교육" className="fm-report-sec" />
          </div>
          <ReportNextStep
            competencies={frameworkCompetencies}
            radar={report.radar_chart}
            details={report.details}
            maxScore={maxScore}
            scale5={scale5}
            courseRec={courseRec}
            courseIsDemo={courseIsDemo}
          />
        </div>
      </div>

      {/* 홈으로 돌아가기 · 새 진단 시작 - 인쇄물·PDF 캡처에서 완전 제외 */}
      {/* (2026-10-23 파일럿 전 1) 완주 리더는 재로그인 시 이 화면으로 오므로, 새 진단은 여기 버튼으로만 시작한다(/start?new=1). */}
      <div data-html2canvas-ignore="true" className="print:hidden flex flex-wrap justify-center gap-3 mt-16 relative z-20 pb-16">
        <button type="button" onClick={() => router.push('/')}
          className="fm-btn">
          홈으로 돌아가기
        </button>
        <button type="button" onClick={() => router.push('/start?new=1')}
          className="fm-btn secondary">
          새 진단을 시작하시겠어요?
        </button>
      </div>
    </main>
  );
}

export default function ReportPage() {
  return <Suspense fallback={<div className="fm-app fm-report" />}><ReportContent /></Suspense>;
}

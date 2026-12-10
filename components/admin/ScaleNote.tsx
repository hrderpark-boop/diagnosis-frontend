// (2026-12-10 P26-6) 관리자 화면의 척도 안내.
// 백엔드가 5점 척도 스위치를 켠 뒤에만 응답에 scale_meta · legacy_scale_note 를 싣는다. 이 칸이 없으면 아무것도 그리지 않는다(지금 화면 그대로).

export interface ScaleMeta {
  scale: number;
  scale5_reports: number;
  legacy_reports: number;
  legacy_note: string;
}

/** 평균·분포·비교가 새 척도 리포트만으로 계산됐다는 한 줄(옛 척도 리포트가 몇 건 빠졌는지 함께). */
export function ScaleMetaNote({ meta, style }: { meta?: ScaleMeta | null; style?: React.CSSProperties }) {
  if (!meta || meta.scale !== 5) return null;
  return (
    <div className="fa-note" style={style}>
      평균·분포·비교는 새 척도(하위역량 5점 만점) 리포트 {meta.scale5_reports}건으로 계산했습니다.
      {meta.legacy_reports > 0 && ` ${meta.legacy_note} ${meta.legacy_reports}건은 계산에 넣지 않았습니다.`}
    </div>
  );
}

/** 옛 척도 리포트 한 줄 표시 — 목록의 점수 아래·상세 머리에 쓴다. */
export function LegacyScaleLine({ note, block }: { note?: string | null; block?: boolean }) {
  if (!note) return null;
  return block
    ? <div className="fa-note fa-section">{note}</div>
    : <div className="fa-muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.4 }}>{note}</div>;
}

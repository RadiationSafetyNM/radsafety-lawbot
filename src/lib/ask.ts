// 질문 1건 → 검색 → 답변.
// 기준 구현은 radsafety-laws/scripts/_ask.py 다. 아래 상수·순서·문자열은 그 파일과 같아야 한다 —
// 임베딩 규약(모델·taskType·차원·재정규화)이 어긋나면 에러 없이 검색 순위만 나빠진다.
import { env } from './env';
import { rpc, select } from './db';
import { recentIndex, type Amend, type Addendum } from './amended';
import { SYS, SYS_UPCOMING, SYS_GUIDE, SYS_GUIDE_DIFF, SYS_PUB, SYS_PUB_DIFF, SYS_BASIS, SYS_ADDENDA } from './prompt';
import { pending, type Pending } from './tracker';
import { expand } from './query';
import { check, type Checks } from './verify';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const EMB_MODEL = 'gemini-embedding-001';
const EMB_DIM = 1024;
const GEN_MODEL = 'gemini-3.6-flash';
const TOPK = 8; // 2026-11-27 5→8 (_ask.py 와 같다 — 근거: radsafety-laws scripts/_topk_eval.py)
const CAP = 20000;
const UP_MAX = 8;
const UP_CAP = 6000;
// 지침(수검 가이드) — 법령과 다른 표·다른 답. 유사도가 이 값을 넘는 조각이 있을 때만 지침 답을 만든다.
// 잠정값(2026-11-27, _ask.py 와 같다). 지침 평가 문항으로 다시 정할 것.
const GUIDE_K = 3;
const GUIDE_MIN = 0.7;
// 차이 한 줄을 위해 넘기는 현행 조문 — 개정된 인용 조문 중 앞의 몇 개만
// 편(Part)으로 거르기 전 후보 수. 가이드는 수검자 종류별 세 편이고 같은 절 제목이 편마다 되풀이된다 —
// 편을 가리지 않으면 병원(허가사용자) 질문에 업무대행자 편 조각이 섞인다. 질문 낱말로 한 편만 고른다(_ask.py 와 같다).
const GUIDE_POOL = 10;
const GUIDE_FETCH = 40; // 수검 준비 항목 조각이 섞여 와도 지침 후보 GUIDE_POOL 개가 남도록(_ask.py 와 같다)
const PARTS: [string, string[]][] = [['Part 2', ['업무대행']], ['Part 3', ['운반', '포장', '운송']]];
const guidePart = (q: string) => PARTS.find(([, words]) => words.some((w) => q.includes(w)))?.[0] ?? 'Part 1';
const DIFF_MAX = 2;
const DIFF_CAP = 5000;

type Row = {
    chunk_id: string;
    content: string;
    metadata: Record<string, string>;
    effective_from: string;
    effective_to?: string | null;
    similarity?: number;
    /** 간행물이 기대는 조문으로 보탠 조각이면 그 간행물 제목(프롬프트의 〔안내자료 근거〕 표시용) */
    basisOf?: string;
};

export type Source = {
    title: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    content: string;
    /** 안내자료가 기대는 조문으로 보탠 근거(화면에서 이것만 펼쳐 두고 나머지는 접는다) */
    basis?: boolean;
    /** 이 조문이 최근 1년 안에 바뀌었으면 그 개정(시행일·종류·전후 비교 위치) */
    amended?: { date: string; kind: string; anchor: string };
};
type GuideRow = { chunk_id: string; content: string; similarity: number;
    metadata: Record<string, unknown> & { cites_changed?: Changed[] } };
/** 지침이 인용한 조문 중 발간(2022-10) 뒤 개정됐거나 바뀔 예정인 것. 인입 때 계산해 둔 값이다. */
/** whole: 고시는 조 단위 개정 표시가 없다 — "고시가 개정됐다"까지만 안다(어느 조인지는 확인 필요). */
/** moved: 조문 번호가 옮겨졌다 — 자료가 적은 번호(cite)는 지금 다른 조문이고, 그 내용은 현행 moved(제목 moved_title)에 있다.
 *  이때 amended·upcoming 은 옮겨 간 조문의 것이다. moved_date: 번호가 바뀐 개정의 시행일(이동표로 확인된 것만). */
export type Changed = { cite: string; amended: string | null; upcoming: string | null; gone?: boolean; whole?: boolean;
    moved?: string; moved_title?: string; moved_date?: string };
/** 표시가 가리키는 현행 조문 — 번호가 옮겨졌으면 옮겨 간 곳. */
const nowCite = (c: Changed) => (c.moved ? `${c.cite.slice(0, c.cite.lastIndexOf(' '))} ${c.moved}` : c.cite);
/** label·sub·published: 칸 제목과 "발간 뒤 바뀐 조문" 문구에 쓴다(수검 가이드 / KINS 간행물). */
export type Guide = { answer: string; sources: { title: string; content: string }[]; changed: Changed[];
    label: string; sub: string; published: string };
/** 정기검사 지적·권고 사례(KINS 방사선안전공지 원문). changed: 관련근거 조문 중 공지 배포 뒤 바뀌었거나 바뀔 예정인 것. */
export type PrepCase = { id: string; kind: string; year: number; title: string; text: string; basis: string; lesson: string;
    changed: Changed[]; source: string; published: string };
/** 관련 수검 준비 항목 카드 — 회원 앱의 수검 준비 목록에서 온 원문. 생성하지 않는다. */
export type Prep = { slug: string; title: string; url: string; docs: string[]; cases: PrepCase[] };
/** 관련 규제해석 — RASIS 방사선규제해석 SOS(원자력안전위원회 유권해석 사례, KINS 공개) 원문. 생성하지 않는다.
 *  changed: 본문·관련규정이 든 조문 중 공개일 뒤 바뀌었거나 바뀔 예정인 것(해석은 공개 당시 법령 기준). */
export type Sos = { mngNo: string; title: string; published: string; category: string; summary: string;
    interpretation: string; refs: string; url: string; changed: Changed[] };
export type Answer = { answer: string; asOf: string; sources: Source[]; upcoming: Source[]; pending: Pending[]; checks: Checks;
    addenda: { title: string; content: string }[];
    guide: Guide | null; prep: Prep[]; sos: Sos[] };

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

/** 근거 카드·프롬프트 [자료 n] 제목. _ask.py 의 disp() 와 같은 규칙.
 *  조문: "법령 제N조제M항(조 제목)" — 항 라벨 ⑤ 는 '제5항' 으로 푼다.
 *  별표: "법령 별표N 표1 행1~10 — 별표 제목(제N조 관련)". 별표 청크의 article 은 위임 조문이라
 *  그걸 제목에 쓰면 별표가 조문으로 보인다(2026-11-21 수정 전 결함). */
export function title(r: Pick<Row, 'chunk_id' | 'metadata'>): string {
    const m = r.metadata;
    const law = m.law_title ?? '?', at = m.article_title ?? '';
    let sub = m.subunit ?? '';
    if (m.attachment_no) {
        let t = `${law} ${m.attachment_no}`;
        if (sub) t += ` ${sub}`;
        else {
            const pm = /_p(\d+)$/.exec(r.chunk_id);
            if (pm) t += ` (${pm[1]}번째 부분)`;
        }
        return at ? `${t} — ${at}` : t;
    }
    sub = sub.replace(new RegExp(`^([${CIRCLED}])\\s*`), (_, c: string) => `제${CIRCLED.indexOf(c) + 1}항`);
    return `${law} ${m.article ?? ''}${sub}` + (at ? `(${at})` : '');
}

const kdate = (d: string) => {
    const [y, m, dd] = d.split('-');
    return `${y}년 ${Number(m)}월 ${Number(dd)}일`;
};

/** 한국 날짜 오늘(YYYY-MM-DD). DB 의 lawbot_today() 와 같은 기준. */
export const todayKST = () =>
    new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

async function embedQuery(q: string): Promise<number[]> {
    const r = await fetch(`${GEMINI}/models/${EMB_MODEL}:embedContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': env('GEMINI_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: `models/${EMB_MODEL}`,
            content: { parts: [{ text: q }] },
            taskType: 'RETRIEVAL_QUERY',
            outputDimensionality: EMB_DIM,
        }),
    });
    if (!r.ok) throw new Error(`임베딩 실패 ${r.status}`);
    const v: number[] = (await r.json()).embedding.values;
    if (v.length !== EMB_DIM) throw new Error(`임베딩 차원 ${v.length} ≠ ${EMB_DIM}`);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) + 1e-9; // 절단 후 재정규화
    return v.map((x) => x / norm);
}

/** 근거 조문 가운데 최근 개정된 것의 그 개정 부칙(시행일·경과조치) — 많아야 둘. _ask.py 의 recent_addenda() 와 같은 규칙. */
const ADD_MAX = 2, ADD_CAP = 1500;
function addendaFor(hits: Row[], recent: Map<string, Amend>, addenda: Map<string, Addendum>): Addendum[] {
    const out: Addendum[] = [];
    for (const h of hits) {
        if (h.metadata.attachment_no) continue;
        const a = addenda.get(recent.get(`${h.metadata.law_title} ${h.metadata.article}`)?.addendaKey ?? '');
        if (a && !out.includes(a)) out.push(a);
    }
    return out.slice(0, ADD_MAX);
}

function buildPrompt(q: string, hits: Row[], up: Row[], asOf: string, adds: Addendum[] = []): string {
    const ctx = hits
        .map((h, i) => {
            const note = ` (시행 ${h.effective_from}${h.effective_to ? `, ${h.effective_to} 삭제 또는 개정 예정` : ''})`;
            return `[자료 ${i + 1}] ${title(h)}${h.basisOf ? ' 〔안내자료 근거〕' : ''}${note}\n${h.content.slice(0, CAP)}`;
        })
        .join('\n\n---\n\n');
    const basisOf = hits.find((h) => h.basisOf)?.basisOf;
    const sys = `${SYS}\n${SYS_UPCOMING}` + (basisOf ? `\n${SYS_BASIS.replace('{title}', basisOf)}` : '') + (adds.length ? `\n${SYS_ADDENDA}` : '');
    let p = `${sys}\n\n기준일: ${asOf}\n\n[근거 자료]\n${ctx}`;
    if (up.length)
        p +=
            '\n\n[시행예정 자료]\n' +
            up
                .map(
                    (u, i) =>
                        `[예정 ${i + 1}] ${title(u)} — ${kdate(u.effective_from)}부터 시행\n${u.content.slice(0, UP_CAP)}`,
                )
                .join('\n\n---\n\n');
    if (adds.length)
        p += '\n\n[개정 부칙]\n' + adds.map((a, i) => `[부칙 ${i + 1}] ${a.law_title} — ${a.effective} 시행 개정\n${a.text.slice(0, ADD_CAP)}`).join('\n\n---\n\n');
    return `${p}\n\n[질문]\n${q}`;
}

async function generate(prompt: string): Promise<string> {
    const r = await fetch(`${GEMINI}/models/${GEN_MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': env('GEMINI_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0 },
        }),
    });
    if (!r.ok) throw new Error(`생성 실패 ${r.status}`);
    const d = await r.json();
    const txt = (d.candidates?.[0]?.content?.parts ?? [])
        .map((p: { text?: string }) => p.text ?? '')
        .join('')
        .trim();
    if (!txt) throw new Error(`생성 빈 응답 (${d.candidates?.[0]?.finishReason ?? '?'})`);
    return txt;
}

const toSource = (r: Row, recent?: Map<string, Amend>): Source => ({
    title: title(r),
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to ?? null,
    content: r.content,
    ...(r.basisOf ? { basis: true } : {}),
    ...amendOf(r, recent),
});

/** 조문 조각(별표 제외)이 최근 개정 표에 있으면 근거 카드에 싣는다. */
function amendOf(r: Row, recent?: Map<string, Amend>): { amended?: { date: string; kind: string; anchor: string } } {
    if (!recent || r.metadata.attachment_no) return {};
    const a = recent.get(`${r.metadata.law_title} ${r.metadata.article}`);
    return a ? { amended: { date: a.date, kind: a.kind, anchor: a.anchor } } : {};
}

/** 지침 조각 제목. _ask.py 의 guide_title() 과 같은 규칙. */
const guideId = (g: GuideRow) => String(g.metadata.guide_id ?? 'kins2022');
/** KINS 이용자지원간행물(짧은 지침·안내자료) — 수검 가이드가 아닌 것. 편(Part)이 없다. */
const isPub = (g: GuideRow) => guideId(g) !== 'kins2022';
/** 회원 앱의 수검 준비 항목 — 답을 만들지 않고 카드로만 보인다. */
const isPrep = (g: GuideRow) => g.metadata.document_type === 'prep';
/** 답으로 다시 쓰지 않고 원문 카드로만 보이는 자료(수검 준비 항목·규제해석 SOS) — 지침 답 검색에서 뺀다. */
const isCard = (g: GuideRow) => g.metadata.document_type === 'prep' || g.metadata.document_type === 'sos';

function guideTitle(g: GuideRow): string {
    const m = g.metadata as Record<string, string>;
    if (isPub(g)) return `${m.short || m.law_title} ${m.section ?? ''} (p.${m.printed_pages ?? '?'})`;
    const crumbs = [m.part, m.section || m.chapter, m.subsection].filter(Boolean);
    return `수검 가이드(2022) ${crumbs.join(' > ')} (p.${m.printed_pages ?? '?'})`;
}

/** '원자력안전법 시행규칙 제121조' → 기준일 현행 본문. _ask.py 의 current_article() 과 같은 조회. */
async function currentArticle(cite: string, today: string, rule = false): Promise<string> {
    const i = cite.lastIndexOf(' ');
    const rows = await select<{ content: string }>('lawbot_chunks', {
        select: 'chunk_id,content', 'metadata->>law_title': `eq.${cite.slice(0, i)}`, 'metadata->>article': `eq.${cite.slice(i + 1)}`,
        // 고시는 수치가 별표에 있다 — 그 조가 위임한 별표 조각까지 함께 가져온다
        'metadata->>document_type': rule ? 'in.(admin_rule,attachment)' : 'eq.law', effective_from: `lte.${today}`,
        or: `(effective_to.is.null,effective_to.gt.${today})`, order: 'chunk_id',
    });
    return rows.map((r) => r.content).join('\n').slice(0, DIFF_CAP);
}

/** 「지침 근거」 줄이 가리킨 쪽(p.N)의 조각만 남긴다. 하나도 못 맞추면 전부 둔다. */
function citedOnly<T extends { title: string }>(sources: T[], answer: string): T[] {
    const line = answer.split('\n').find((l) => l.trim().startsWith('「지침 근거」')) ?? '';
    const keep = sources.filter((s) => { const m = /\(p\.[^)]*\)$/.exec(s.title); return !!m && !!line && line.includes(m[0]); });
    return keep.length ? keep : sources;
}

/** 지침 답. 관련 조각이 없으면 null(둘째 칸을 띄우지 않는다). 법령 답과 독립이며, 실패해도 법령 답은 나간다. */
/** 지침 검색(생성 전). 한 번에 한 자료로만 답한다 — 가장 가까운 조각이 속한 자료(수검 가이드 또는 간행물 1종). */
async function guideHits(question: string, found: GuideRow[]): Promise<GuideRow[]> {
    try {
        const part = guidePart(question);
        // 같은 표에 수검 준비 항목(document_type='prep', 카드로만 보이는 자료)이 함께 있다 — 넉넉히 받아 지침 조각만 남긴다
        const pool = found.filter((g) => !isCard(g)).slice(0, GUIDE_POOL)
            .filter((g) => g.similarity >= GUIDE_MIN && (isPub(g) || String(g.metadata.part ?? '').startsWith(part)));
        if (!pool.length) return [];
        const gid = guideId(pool[0]);
        return pool.filter((g) => guideId(g) === gid).slice(0, GUIDE_K);
    } catch (e) {
        console.error('[lawbot] 지침 검색 실패', e);
        return [];
    }
}

/** 간행물이 기대는 조문(meta.json basis)의 기준일 현행 조각 — 법령 답의 근거 자료에 보탠다.
 *  간행물의 낱말(폐칼럼·제너레이터 등)은 조문에 없어 질문만으로는 그 조문이 검색되지 않는다.
 *  질문과의 관련성은 간행물 조각이 맞았다는 사실로 세운다 — 그래서 유사도는 그 조각의 값을 물려준다. */
const BASIS_MAX = 6;
async function basisRows(hits: GuideRow[], today: string): Promise<Row[]> {
    if (!hits.length || !isPub(hits[0])) return [];
    try {
        const cites = ((hits[0].metadata.basis ?? []) as { cite: string }[]).map((b) => b.cite);
        const out: Row[] = [];
        for (const cite of cites) {
            const i = cite.lastIndexOf(' ');
            const rows = await select<Row>('lawbot_chunks', {
                select: 'chunk_id,content,metadata,effective_from,effective_to',
                'metadata->>law_title': `eq.${cite.slice(0, i)}`, 'metadata->>article': `eq.${cite.slice(i + 1)}`,
                'metadata->>document_type': 'in.(law,admin_rule)', effective_from: `lte.${today}`,
                or: `(effective_to.is.null,effective_to.gt.${today})`, order: 'chunk_id',
            });
            out.push(...rows.map((r) => ({ ...r, similarity: hits[0].similarity, basisOf: String(hits[0].metadata.law_title ?? '') })));
        }
        return out.slice(0, BASIS_MAX);
    } catch (e) {
        console.error('[lawbot] 지침 근거 조문 조회 실패', e);
        return [];
    }
}

async function askGuide(question: string, hits: GuideRow[], today: string): Promise<Guide | null> {
    try {
        if (!hits.length) return null;
        const pub = isPub(hits[0]);
        const m0 = hits[0].metadata as Record<string, string>;
        const body = hits.map((g, i) => `[지침 ${i + 1}] ${guideTitle(g)}\n${g.content.slice(0, CAP)}`).join('\n\n---\n\n');
        const changed: Changed[] = [];
        for (const g of hits)
            for (const c of g.metadata.cites_changed ?? [])
                if (!changed.some((x) => x.cite === c.cite)) changed.push(c);
        // 개정된 인용 조문의 현행 본문 — 차이 한 줄(※ 현행과 다른 점)을 위해서만 넘긴다
        const amended = changed.filter((c) => c.amended).slice(0, DIFF_MAX);
        const cur = (await Promise.all(amended.map(async (c) => [nowCite(c), await currentArticle(nowCite(c), today, !!c.whole)] as const))).filter(([, t]) => t);
        let prompt = pub
            ? SYS_PUB.replace('{publisher}', m0.publisher ?? '').replace('{title}', m0.law_title ?? '').replace('{published}', m0.published_label ?? '')
            : SYS_GUIDE;
        if (cur.length) prompt += `\n${pub ? SYS_PUB_DIFF : SYS_GUIDE_DIFF}`;
        if (pub) prompt += `\n\n기준일: ${today}`;      // 기한이 있는 경과 조치를 오늘과 견주게 한다
        prompt += `\n\n[지침 자료]\n${body}`;
        if (cur.length) prompt += '\n\n[현행 조문]\n' + cur.map(([c, t]) => `[현행] ${c}\n${t}`).join('\n\n---\n\n');
        const answer = await generate(`${prompt}\n\n[질문]\n${question}`);
        // 모델이 관련 없다고 본 경우 — 빈 칸을 띄우지 않는다(_ask.py 와 같은 규칙)
        if (answer.includes('「지침 근거」 없음') || answer.slice(0, 40).includes('해당 내용이 없습니다')) return null;
        return {
            answer, changed, sources: citedOnly(hits.map((g) => ({ title: guideTitle(g), content: g.content })), answer),
            label: pub ? (m0.short || m0.law_title || 'KINS 안내자료') : '수검 가이드',
            sub: pub ? `KINS ${m0.published_label ?? ''} 배포` : 'KINS 2022년판',
            published: pub ? (m0.published_label ?? '') : '2022년 10월',
        };
    } catch (e) {
        console.error('[lawbot] 지침 답 실패', e);
        return null;
    }
}

/** 관련 수검 준비 항목 카드. 사례 조각(사례 하나)과 항목 조각(제목·준비 서류)의 문턱이 다르다 —
 *  2026-12-04 질문 15건으로 잰 값: 사례는 맞는 것이 0.69 이상·틀린 것이 0.65 이하로 갈리지만,
 *  항목 조각은 짧은 목록이라 맞든 틀리든 0.62~0.69 에 몰린다. 그래서 항목은 높은 문턱으로 하나만 띄운다. */
const PREP_CASE_MIN = 0.685; // 2026-12-04 검색용 낱말을 붙인 뒤 13문항 재측정: 맞는 사례 0.689 이상, 틀린 사례 최고 0.682(선량한도)
const PREP_ITEM_MIN = 0.72;
const PREP_MAX = 2;       // 카드(항목) 수
const PREP_CASES = 3;     // 사례 수
// 사례가 27건으로 늘어난 뒤(2026-12-04 질문 10건 재측정): 둘째·셋째 사례는 첫째와 0.03 안쪽일 때만 —
// 0.68 을 겨우 넘는 곁가지 사례(예: 대리자 질문의 '신규교육' 0.682)를 떨군다.
const PREP_NEAR = 0.03;
function prepCards(found: GuideRow[]): Prep[] {
    const rows = found.filter(isPrep);
    const top = rows.find((g) => g.metadata.case_id)?.similarity ?? 0;
    const picked = [...rows.filter((g) => g.metadata.case_id && g.similarity >= PREP_CASE_MIN && g.similarity >= top - PREP_NEAR).slice(0, PREP_CASES),
        ...rows.filter((g) => !g.metadata.case_id && g.similarity >= PREP_ITEM_MIN).slice(0, 1)]
        .sort((a, b) => b.similarity - a.similarity);
    const cards = new Map<string, Prep>();
    for (const g of picked) {
        const m = g.metadata as unknown as Prep;
        const card = cards.get(m.slug) ?? { slug: m.slug, title: m.title, url: m.url, docs: m.docs ?? [], cases: [] };
        for (const c of m.cases ?? []) if (!card.cases.some((x) => x.id === c.id)) card.cases.push(c);
        cards.set(m.slug, card);
    }
    return [...cards.values()].slice(0, PREP_MAX);
}

/** 카드 자료 검색. 카드 전용 함수(radsafety-laws sql/003)가 DB 에 아직 없으면 null — 부르는 쪽이 대신할 길을 정한다. */
async function cardRows(kind: 'prep' | 'sos', vec: string, count: number): Promise<GuideRow[] | null> {
    try {
        return await rpc<GuideRow[]>('lawbot_card_match', { query_embedding: vec, kind, match_count: count });
    } catch {
        return null;
    }
}

/** 관련 규제해석 카드. 2026-12-04 질문 14건으로 잰 값: 꼭 맞는 글은 0.78 이상, 곁가지는 0.69~0.72 —
 *  0.73 이상만, 둘째는 첫째와 0.03 안쪽일 때만 보인다(같은 주제의 이웃 해석). */
const SOS_MIN = 0.73;
const SOS_MAX = 2;
function sosCards(rows: GuideRow[]): Sos[] {
    const top = rows[0]?.similarity ?? 0;
    return rows.filter((g) => g.similarity >= SOS_MIN && g.similarity >= top - PREP_NEAR).slice(0, SOS_MAX).map((g) => {
        const m = g.metadata as Record<string, unknown>;
        return { mngNo: String(m.mng_no ?? ''), title: String(m.title ?? ''), published: String(m.published ?? ''),
            category: [m.category, ...((m.keywords as string[]) ?? [])].filter(Boolean).join(' · '),
            summary: String(m.summary ?? ''), interpretation: String(m.interpretation ?? ''), refs: String(m.refs ?? ''),
            url: String(m.url ?? ''), changed: (m.changed as Changed[]) ?? [] };
    });
}

export async function ask(question: string, asOf?: string): Promise<Answer> {
    const when = asOf ?? todayKST();
    const vec = '[' + (await embedQuery(expand(question))).map((x) => x.toFixed(7)).join(',') + ']'; // 검색에만 용어 병기
    const [found, gfound, prepRows, sosRows] = await Promise.all([
        rpc<Row[]>('lawbot_match', { query_embedding: vec, match_count: TOPK, as_of: when }),
        rpc<GuideRow[]>('lawbot_guide_match', { query_embedding: vec, match_count: GUIDE_FETCH })
            .catch((e) => { console.error('[lawbot] 지침 검색 실패', e); return [] as GuideRow[]; }),
        cardRows('prep', vec, 10),
        cardRows('sos', vec, 4),
    ]);
    const ghits = await guideHits(question, gfound);
    // 간행물이 맞았으면 그 간행물이 기대는 조문을 근거 자료 앞에 둔다(수검 가이드에는 적용하지 않는다)
    const basis = await basisRows(ghits, when);
    const hits = [...basis, ...found.filter((h) => !basis.some((b) => b.chunk_id === h.chunk_id))];
    const up = hits.length
        ? (await rpc<Row[]>('lawbot_upcoming', { chunk_ids: hits.map((h) => h.chunk_id), as_of: when })).slice(0, UP_MAX)
        : [];
    const recentP = recentIndex(when);                 // 최근 1년 개정 표(실패하면 빈 표)
    const guideP = askGuide(question, ghits, when);      // 법령 답과 나란히 만든다(기다리는 시간을 겹친다)
    const { recent, addenda } = await recentP;        // 캐시된 파일 읽기라 기다림이 짧다
    const adds = addendaFor(hits, recent, addenda);
    const answer = await generate(buildPrompt(question, hits, up, when, adds));
    return {
        guide: await guideP,                     // 지침 답(없으면 null) — 법령 답과 섞지 않는다
        // 관련 수검 준비 항목·규제해석(원문 카드 — 생성하지 않는다). 카드 전용 함수가 없던 때의 DB 면 지침 검색 결과에 섞여 온 것을 쓴다.
        prep: prepCards(prepRows ?? gfound),
        sos: sosCards(sosRows ?? []),
        answer, asOf: when, sources: hits.map((h) => toSource(h, recent)), upcoming: up.map((u) => toSource(u)),
        addenda: adds.map((a) => ({ title: `${a.law_title} ${a.header}`, content: a.text })),   // 답에 넘긴 개정 부칙(근거 카드로 보인다)
        pending: pending(question, hits),   // 공포 전 동향 — 생성에는 넘기지 않았다
        // 검증 표시(전문가 보조용 — 막지 않고 경고만). _verify.py 와 같은 규칙.
        checks: check(answer, [...hits.map((h) => ({ similarity: h.similarity ?? 0, title: title(h), content: h.content })),
                          // 부칙을 근거로 든 답이 '검색 근거에 없는 인용'으로 잡히지 않게 한다
                          ...adds.map((a) => ({ similarity: 0, title: `${a.law_title} 부칙 ${(a.text.match(/제\d+조/g) ?? []).join(' ')}`, content: a.text }))],
                      up.map((u) => u.content)),
    };
}

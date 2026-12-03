// 최근 개정(이미 시행된 것) — 조문마다 "언제 바뀌었고, 바뀌기 전에는 어땠는가" (2026-12-03).
// 원천 = radsafety-laws 의 data/amend-history.json (공개 저장소 raw). 법령이 갱신될 때 그쪽 CI 가 다시 만든다 —
// 이쪽은 배포 없이 따라간다. DB 를 쓰지 않는다(옛 판본은 DB 에서 정리되므로 '바뀌기 전' 글이 거기 없다).
// 못 읽으면 이 기능만 조용히 꺼진다(답은 그대로 나간다).
import { createHash } from 'node:crypto';
import { textDiff, RAD_KW, RAD_LAW_KW, type Seg } from './upcoming';

const URL_ = import.meta.env.LAWBOT_AMEND_URL
    ?? 'https://raw.githubusercontent.com/RadiationSafetyNM/radsafety-laws/main/data/amend-history.json';
const TTL = 10 * 60 * 1000;
const todayKST = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);   // ask.ts 와 같은 기준(순환 참조를 피해 따로 둔다)
/** 답의 한 줄에 쓰는 기간 — 이보다 오래된 개정은 '최근'이라 하지 않는다. */
export const RECENT_DAYS = 365;

type Raw = { id: string; document_type: string; law_title: string; article: string; article_title: string;
    kind: 'changed' | 'added' | 'removed'; effective: string; promulgated: string; amend_type: string; before: string; after: string;
    addenda_key?: string };
/** 그 개정으로 새로 붙은 부칙(시행일·경과조치). key = '법령명:시행일' */
export type Addendum = { key: string; law_title: string; effective: string; header: string; text: string };
export type Amend = { anchor: string; law: string; article: string; title: string; kind: '개정' | '신설' | '삭제';
    date: string; cls: 'medical' | 'other'; hash: string; addendaKey: string };
export type AmendEntry = Amend & { diff: Seg[] };

const KIND = { changed: '개정', added: '신설', removed: '삭제' } as const;
const anchorOf = (id: string) => 'a' + createHash('sha1').update(id).digest('hex').slice(0, 10);

let cache: { at: number; raw: Raw[]; note: string; addenda: Addendum[] } | null = null;
async function load(): Promise<{ raw: Raw[]; note: string; addenda: Addendum[] }> {
    if (cache && Date.now() - cache.at < TTL) return cache;
    const r = await fetch(URL_, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`개정 이력 ${r.status}`);
    const d = await r.json();
    cache = { at: Date.now(), raw: d.items ?? [], note: d.note ?? '', addenda: d.addenda ?? [] };
    return cache;
}

function meta(x: Raw): Amend {
    const text = `${x.before}\n${x.after}`;
    const rad = RAD_LAW_KW.some((k) => x.law_title.includes(k)) || RAD_KW.some((k) => text.includes(k));
    return {
        anchor: anchorOf(x.id), law: x.law_title, article: x.article, title: x.article_title, kind: KIND[x.kind],
        date: x.effective, cls: rad ? 'medical' : 'other',
        hash: createHash('sha256').update(`${x.before}\n---\n${x.after}`).digest('hex').slice(0, 16),
        addendaKey: x.addenda_key ?? '',
    };
}

/** 화면용 — 최근 개정 전부(새 것부터)와 조문별 전후 비교. */
export async function amended(): Promise<{ today: string; note: string; medical: AmendEntry[]; other: AmendEntry[]; addenda: Map<string, Addendum> }> {
    const { raw, note, addenda } = await load();
    const all = raw.map((x) => ({ ...meta(x), diff: textDiff(x.before, x.after) }));
    return { today: todayKST(), note, medical: all.filter((e) => e.cls === 'medical'), other: all.filter((e) => e.cls === 'other'),
        addenda: new Map(addenda.map((a) => [a.key, a])) };
}

/** 기계용 목록(전후 글 없음). */
export async function amendedList(): Promise<Amend[]> {
    return (await load()).raw.map(meta);
}

/** 답의 근거 조문이 최근에 바뀌었는가 — (법령명, 조) → 가장 최근 개정. 실패하면 빈 표(기능만 꺼진다). */
export async function recentIndex(today: string): Promise<{ recent: Map<string, Amend>; addenda: Map<string, Addendum> }> {
    const out = new Map<string, Amend>();
    let addenda = new Map<string, Addendum>();
    try {
        const since = new Date(Date.parse(today) - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
        const d = await load();
        addenda = new Map(d.addenda.map((a) => [a.key, a]));
        for (const x of d.raw) {
            const k = `${x.law_title} ${x.article}`;
            if (x.effective >= since && x.effective <= today && !out.has(k)) out.set(k, meta(x));   // 새 것부터 정렬돼 있다
        }
    } catch (e) {
        console.error('[lawbot] 개정 이력 읽기 실패', e);
    }
    return { recent: out, addenda };
}

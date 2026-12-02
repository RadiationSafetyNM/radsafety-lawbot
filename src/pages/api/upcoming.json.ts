import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import { upcoming, type Entry } from '../../lib/upcoming';

// 개정 예정 목록(기계용) — radsafety 앱의 감시(watch)가 하루 한 번 읽어 새 개정을 회원에게 알린다(2026-12-02).
// 화면(/upcoming)과 같은 함수에서 나오므로 화면에 보이는 것과 알림이 어긋나지 않는다. 접근 코드 없이 열린다.
//   cls: medical(의료기관 관련) | new(분류 전 — 본 목록에 낸다) | other(원자로·핵연료 등, 접어 둔 것)
//   hash: 바뀌는 문장의 지문 — 시행 전에 다시 개정돼 내용이 달라지면 값이 바뀐다.
const item = (e: Entry) => ({
    id: e.key, date: e.date, title: e.title, kind: e.kind, cls: e.cls, note: e.note,
    hash: createHash('sha256')
        .update(e.diff.filter((s) => s.t !== 'same').map((s) => `${s.t}:${s.text}`).join('\n'))
        .digest('hex').slice(0, 16),
});

export const GET: APIRoute = async () => {
    try {
        const u = await upcoming();
        return new Response(JSON.stringify({ today: u.today, items: [...u.medical, ...u.other].map(item) }), {
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600',
            },
        });
    } catch (e) {
        console.error('[lawbot] upcoming.json 실패', e);
        return new Response(JSON.stringify({ error: '목록을 만들지 못했습니다' }), {
            status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
};

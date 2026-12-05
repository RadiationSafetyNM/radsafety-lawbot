import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { select } from '../../lib/db';

// 이용 횟수 합계(기계용) — radsafety 앱의 관리자 「사용 현황」이 서버끼리 읽는다(2026-12-05).
// 두 프로젝트가 이미 나눠 가진 비밀값(LAWBOT_PASS_SECRET)을 머리글로 보낸다. 내주는 것은 날짜·사건·구분·횟수뿐이다.
const secret = () =>
    process.env.LAWBOT_PASS_SECRET ?? (import.meta.env as Record<string, string | undefined>).LAWBOT_PASS_SECRET ?? '';

export const GET: APIRoute = async ({ request, url }) => {
    const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    const s = secret();
    const got = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    const a = Buffer.from(got), b = Buffer.from(s);
    if (s.length < 16 || a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: '권한이 없습니다' }, 401);
    const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 1), 90);
    const since = new Date(Date.now() + 9 * 3600e3 - days * 86400e3).toISOString().slice(0, 10);
    try {
        const rows = await select<{ day: string; event: string; who: string; count: number }>('lawbot_usage_daily', {
            select: 'day,event,who,count', day: `gte.${since}`, order: 'day.asc',
        });
        return json({ since, rows });
    } catch (e) {
        console.error('[lawbot] usage.json 실패', e);
        return json({ error: '집계를 읽지 못했습니다(표가 아직 없을 수 있습니다)' }, 502);
    }
};

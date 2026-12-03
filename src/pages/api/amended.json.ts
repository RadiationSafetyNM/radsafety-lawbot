import type { APIRoute } from 'astro';
import { amendedList } from '../../lib/amended';

// 최근 개정 목록(기계용) — radsafety 앱의 감시(watch)가 하루 한 번 읽어 "법령 개정 시행"을 회원에게 알린다(2026-12-03).
// 화면(/amended)과 같은 원천. 접근 코드 없이 열린다. link = 그 조문의 전후 비교 위치.
export const GET: APIRoute = async () => {
    try {
        const items = (await amendedList()).map((a) => ({
            id: a.anchor, date: a.date, title: `${a.law} ${a.article}${a.title ? `(${a.title})` : ''}`,
            kind: a.kind, cls: a.cls, hash: a.hash, link: `/amended#${a.anchor}`,
        }));
        return new Response(JSON.stringify({ items }), {
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600' },
        });
    } catch (e) {
        console.error('[lawbot] amended.json 실패', e);
        return new Response(JSON.stringify({ error: '목록을 만들지 못했습니다' }), {
            status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
};

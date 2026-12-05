import { defineMiddleware } from 'astro:middleware';
import { COOKIE, cookieOk } from './lib/gate';
import { COOKIE_M, sessionMember } from './lib/pass';
import { bump, type UsageEvent } from './lib/usage';

// 접근 코드(운영자·시험용) 또는 회원 입장권(radsafety 앱의 승인 회원)을 통과한 요청만 화면과 API 에 닿는다.
// 통과 못 하면 화면은 /enter 로, API 는 401.
// 예외(2026-12-02): 개정 예정 화면과 그 목록(JSON)은 접근 코드 없이 열린다 — 법제처 공개 자료를 비교한 것이고
// LLM 을 쓰지 않아 비용이 없다. radsafety 앱이 이 목록을 읽어 새 개정을 회원에게 알리고, 알림이 이 화면을 가리킨다.
// /api/usage.json 은 스스로 비밀값을 확인한다(앱 서버가 읽는다).
const OPEN = new Set(['/enter', '/api/health', '/favicon.svg', '/upcoming', '/api/upcoming.json', '/amended', '/api/amended.json', '/api/usage.json']);
// 화면 열람 횟수(2026-12-05) — 어느 화면이 쓰이는지만 센다. 누구인지·무엇을 물었는지는 남기지 않는다(lib/usage.ts).
const VIEW: Record<string, UsageEvent> = { '/': 'view_ask', '/upcoming': 'view_upcoming', '/amended': 'view_amended' };
export const onRequest = defineMiddleware(async (ctx, next) => {
    const path = ctx.url.pathname;
    const allowed = OPEN.has(path) || path.startsWith('/_astro/')
        || cookieOk(ctx.cookies.get(COOKIE)?.value) || !!sessionMember(ctx.cookies.get(COOKIE_M)?.value);
    if (allowed) {
        if (ctx.request.method === 'GET' && VIEW[path]) await bump(VIEW[path], ctx.request, ctx.cookies);
        return next();
    }
    if (path.startsWith('/api/'))
        return new Response(JSON.stringify({ error: '로그인이 필요합니다' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    return ctx.redirect('/enter');
});

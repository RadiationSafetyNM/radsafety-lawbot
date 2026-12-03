import { defineMiddleware } from 'astro:middleware';
import { COOKIE, cookieOk } from './lib/gate';
import { COOKIE_M, sessionMember } from './lib/pass';

// 접근 코드(운영자·시험용) 또는 회원 입장권(radsafety 앱의 승인 회원)을 통과한 요청만 화면과 API 에 닿는다.
// 통과 못 하면 화면은 /enter 로, API 는 401.
// 예외(2026-12-02): 개정 예정 화면과 그 목록(JSON)은 접근 코드 없이 열린다 — 법제처 공개 자료를 비교한 것이고
// LLM 을 쓰지 않아 비용이 없다. radsafety 앱이 이 목록을 읽어 새 개정을 회원에게 알리고, 알림이 이 화면을 가리킨다.
const OPEN = new Set(['/enter', '/api/health', '/favicon.svg', '/upcoming', '/api/upcoming.json', '/amended', '/api/amended.json']);
export const onRequest = defineMiddleware((ctx, next) => {
    const path = ctx.url.pathname;
    if (OPEN.has(path) || path.startsWith('/_astro/')) return next();
    if (cookieOk(ctx.cookies.get(COOKIE)?.value)) return next();
    if (sessionMember(ctx.cookies.get(COOKIE_M)?.value)) return next();
    if (path.startsWith('/api/'))
        return new Response(JSON.stringify({ error: '로그인이 필요합니다' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    return ctx.redirect('/enter');
});

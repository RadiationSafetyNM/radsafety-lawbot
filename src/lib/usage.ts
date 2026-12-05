// 이용 횟수(2026-12-05) — "몇 번 쓰였는가"만 센다. 질문 내용·회원표지·접속 주소는 어디에도 남기지 않는다.
// radsafety 앱의 관리자 「사용 현황」이 /api/usage.json 으로 합계를 읽어 앱 집계 옆에 보여 준다.
// 표·함수 = radsafety-lawbot/sql/004_usage.sql. 기록 실패는 조용히 넘긴다(집계 때문에 답이 막히면 안 된다).
import type { AstroCookies } from 'astro';
import { rpc } from './db';
import { COOKIE, cookieOk } from './gate';
import { COOKIE_M, sessionMember } from './pass';

export type UsageEvent = 'view_ask' | 'ask' | 'view_upcoming' | 'view_amended';
export type UsageWho = 'member' | 'guest' | 'admin';

/** 관리자 기기 표식 — 앱이 관리자 기기에서 보낸 입장(?a=1)에 붙는다. 값에 신원은 없다. */
export const COOKIE_ADM = 'lawbot_adm';

// 사람이 아닌 요청(상태 점검·크롤러·명령줄 도구). 앱의 monitor.ts 와 같은 기준 — 세면 순위가 기계로 채워진다.
const NON_HUMAN_UA =
    /bot|crawl|spider|slurp|headless|playwright|puppeteer|lighthouse|pingdom|uptime|monitor|vercel-screenshot|curl\/|wget\/|python-requests|undici|^node(\/|$)|node-fetch|go-http-client|okhttp|axios|RadSafety-watch/i;
export function isMachine(request: Request): boolean {
    if (request.headers.get('x-radsafety-monitor')) return true;
    const ua = request.headers.get('user-agent') ?? '';
    return ua.trim() === '' || NON_HUMAN_UA.test(ua);
}

/** 누구의 접속인가. 접근 코드는 운영자·시험용이라 관리자로 센다. */
export function whoOf(cookies: AstroCookies): UsageWho {
    if (cookies.get(COOKIE_ADM)?.value === '1' || cookieOk(cookies.get(COOKIE)?.value)) return 'admin';
    return sessionMember(cookies.get(COOKIE_M)?.value) ? 'member' : 'guest';
}

/** 한 번 센다. 던지지 않는다. */
export async function bump(event: UsageEvent, request: Request, cookies: AstroCookies): Promise<void> {
    try {
        if (isMachine(request)) return;
        await rpc('lawbot_usage_bump', { p_event: event, p_who: whoOf(cookies) });
    } catch (e) {
        console.warn('[lawbot] 이용 횟수 기록 실패', (e as Error).message);
    }
}

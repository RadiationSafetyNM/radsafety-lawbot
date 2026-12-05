import type { APIRoute } from 'astro';
import { ask } from '../../lib/ask';
import { takeAsk, LIMIT_MSG } from '../../lib/limit';
import { COOKIE_M, sessionMember } from '../../lib/pass';
import { bump } from '../../lib/usage';

const MAX_Q = 500;

export const POST: APIRoute = async ({ request, clientAddress, cookies }) => {
    const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    let q = '';
    let asOf: string | undefined;
    try {
        const b = await request.json();
        q = String(b.question ?? '').trim();
        if (typeof b.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.asOf)) asOf = b.asOf;
    } catch {
        return json({ error: '요청 형식이 올바르지 않습니다' }, 400);
    }
    if (!q) return json({ error: '질문을 입력해 주십시오' }, 400);
    if (q.length > MAX_Q) return json({ error: `질문은 ${MAX_Q}자 이내로 써 주십시오` }, 400);
    // 하루 한도 — 형식이 맞는 질문만 센다(빈 질문·긴 질문은 위에서 걸러져 횟수를 쓰지 않는다)
    let ip = 'unknown';
    try { ip = clientAddress; } catch {
        ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
    }
    // 회원 입장권으로 들어왔으면 회원 단위로, 아니면(접근 코드) 접속 주소 단위로 센다
    const take = await takeAsk(ip, sessionMember(cookies.get(COOKIE_M)?.value));
    if (take.state !== 'ok') return json({ error: LIMIT_MSG[take.state] }, take.state === 'unknown' ? 503 : 429);
    await bump('ask', request, cookies);   // 횟수만 — 질문 내용은 남기지 않는다
    try {
        return json({ ...(await ask(q, asOf)), left: take.left });
    } catch (e) {
        console.error('[lawbot] ask 실패', e);
        return json({ error: '답변을 만들지 못했습니다. 잠시 뒤 다시 시도해 주십시오.' }, 502);
    }
};

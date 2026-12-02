// 질문 횟수 제한 — 하루 한도(2026-12-02). 판정·기록은 DB 함수 lawbot_ask_take(sql/003_ask_limit.sql) 한 번.
//   · 회원 한 사람: 하루 PER_MEMBER 번(회원 입장권으로 들어온 경우 — 접속 주소가 아니라 회원 단위로 센다)
//   · 접속 주소 하나: 하루 PER_IP 번(접근 코드로 들어온 운영자·시험용)   · 전체: 하루 DAILY 번   (하루 = 한국 시간)
// 숫자는 환경값 LAWBOT_ASK_PER_MEMBER · LAWBOT_ASK_PER_IP · LAWBOT_ASK_DAILY 로 바꾼다(재배포 없이 Vercel env 만).
// DB 를 못 읽으면 막는다(fail closed) — 답을 만들려면 어차피 DB 가 필요하고, 한도를 확인할 수 없는데
// 비용이 드는 호출을 내보내지 않는다.
import { rpc } from './db';
import { whoOf } from './gate';

const num = (name: string, dflt: number) => {
    const v = Number(process.env[name] ?? (import.meta.env as Record<string, string | undefined>)[name]);
    return Number.isInteger(v) && v > 0 ? v : dflt;
};
export const perMember = () => num('LAWBOT_ASK_PER_MEMBER', 5);
export const perIp = () => num('LAWBOT_ASK_PER_IP', 20);
export const daily = () => num('LAWBOT_ASK_DAILY', 100);

export type Take = { state: 'ok' | 'ip' | 'all' | 'unknown'; left: number };

/** 질문 한 번을 쓴다. ok 일 때만 답을 만든다. left = 이 사람(회원 또는 접속 주소)이 오늘 더 물을 수 있는 횟수. */
export async function takeAsk(ip: string, member: string | null = null): Promise<Take> {
    const who = member ? `m:${member}` : whoOf(ip);
    const max = member ? perMember() : perIp();
    try {
        const [r] = await rpc<{ state: 'ok' | 'ip' | 'all'; mine: number; total: number }[]>('lawbot_ask_take', {
            p_who: who, p_ip_max: max, p_all_max: daily(),
        });
        return { state: r.state, left: Math.max(0, Math.min(max - r.mine, daily() - r.total)) };
    } catch (e) {
        console.error('[lawbot] 질문 한도 확인 실패', e);
        return { state: 'unknown', left: 0 };
    }
}

export const SORRY = '현재 비용 지원 없이 앱을 운영하고 있어 질문 횟수를 제한하고 있습니다. 양해 부탁드립니다.';
export const LIMIT_MSG: Record<Exclude<Take['state'], 'ok'>, string> = {
    ip: `오늘 질문 횟수를 모두 썼습니다. 내일 다시 이용해 주십시오. ${SORRY}`,
    all: `오늘은 전체 질문 한도에 이르렀습니다. 내일 다시 이용해 주십시오. ${SORRY}`,
    unknown: '지금은 질문을 받을 수 없습니다. 잠시 뒤 다시 시도해 주십시오.',
};

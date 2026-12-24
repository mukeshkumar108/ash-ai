import { finishErasures } from '@/lib/account';
import { runCheckIns } from '@/lib/checkin';
import { withWorkerHeartbeat } from '@/lib/observability/worker-heartbeat';

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  return Response.json(await withWorkerHeartbeat('checkin', async () => ({ ...(await runCheckIns()), erasures: await finishErasures() })));
}

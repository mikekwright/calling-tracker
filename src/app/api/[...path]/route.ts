import { handle } from '@/server/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Props = { params: Promise<{ path: string[] }> };
const run = async (req: Request, { params }: Props) => handle(req, (await params).path);

export { run as GET, run as POST, run as PATCH, run as DELETE };

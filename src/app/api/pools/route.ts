import { NextResponse } from 'next/server';
import { getPool, getPoolsMulti, getTokenTopPools, searchPools, dataSource } from '@/lib/coingecko';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const address = searchParams.get('address')?.trim();
  const token = searchParams.get('token')?.trim();
  const query = searchParams.get('q')?.trim();
  const multi = searchParams.get('multi')?.trim();
  try {
    if (address) {
      const pool = await getPool(address);
      return NextResponse.json({ source: dataSource(), pool });
    }
    if (multi) {
      const pools = await getPoolsMulti(multi.split(',').map((s) => s.trim()));
      return NextResponse.json({ source: dataSource(), pools });
    }
    if (token) {
      // A token NAME/SYMBOL (e.g. "SOL") is not a mint address — the token
      // endpoint 404s on it. Fall back to the search endpoint instead of
      // failing: searching "SOL" must return SOL pools, not a 502.
      try {
        const pools = await getTokenTopPools(token);
        return NextResponse.json({ source: dataSource(), pools });
      } catch {
        const pools = await searchPools(token);
        return NextResponse.json({ source: dataSource(), pools });
      }
    }
    if (query) {
      const pools = await searchPools(query);
      return NextResponse.json({ source: dataSource(), pools });
    }
    return NextResponse.json({ error: 'Pass ?address=, ?token=, ?q= or ?multi=' }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load pools' },
      { status: 502 },
    );
  }
}

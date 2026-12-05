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
      const pools = await getTokenTopPools(token);
      return NextResponse.json({ source: dataSource(), pools });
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

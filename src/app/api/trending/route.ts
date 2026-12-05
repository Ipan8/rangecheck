import { NextResponse } from 'next/server';
import { getTrendingPools, dataSource } from '@/lib/coingecko';

export async function GET() {
  try {
    const pools = await getTrendingPools(1);
    return NextResponse.json({ source: dataSource(), pools });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load trending pools' },
      { status: 502 },
    );
  }
}

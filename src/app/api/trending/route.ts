import { NextResponse } from 'next/server';
import { getTrendingPools, getEstablishedPools, dataSource } from '@/lib/coingecko';

export async function GET() {
  try {
    // Sequential on purpose: getEstablishedPools reuses this trending list,
    // so the upstream URL is fetched once per request (Promise.all would
    // race the in-memory cache and fetch it twice).
    const pools = await getTrendingPools(1);
    const established = await getEstablishedPools(pools);
    return NextResponse.json({ source: dataSource(), pools, established });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load trending pools' },
      { status: 502 },
    );
  }
}

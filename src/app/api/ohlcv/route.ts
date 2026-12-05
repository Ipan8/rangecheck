import { NextResponse } from 'next/server';
import { getPoolOhlcv, dataSource } from '@/lib/coingecko';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const address = searchParams.get('address')?.trim();
  if (!address) return NextResponse.json({ error: 'Pass ?address=' }, { status: 400 });
  const timeframe = (searchParams.get('timeframe') as 'day' | 'hour' | 'minute') || 'day';
  const aggregate = Math.max(1, Math.min(60, Number(searchParams.get('aggregate') ?? 1) || 1));
  const limit = Math.max(2, Math.min(1000, Number(searchParams.get('limit') ?? 90) || 90));
  try {
    const candles = await getPoolOhlcv(address, timeframe, aggregate, limit);
    return NextResponse.json({ source: dataSource(), address, candles });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load OHLCV' },
      { status: 502 },
    );
  }
}

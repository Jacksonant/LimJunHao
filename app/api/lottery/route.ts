import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_LOTTERY_ID, getLottoConfig } from '@/lib/lotteryConfig';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const page = Math.max(0, Number.parseInt(searchParams.get('page') || '0', 10) || 0);
  const pageSize = 1000;
  const { tableName, bonusCount } = getLottoConfig(searchParams.get('type') || DEFAULT_LOTTERY_ID);
  const columns: string = bonusCount > 0 ? 'id,draw_date,numbers,special,bonus' : 'id,draw_date,numbers,special';

  try {
    const { data, count, error } = await supabase
      .from(tableName)
      .select(columns, { count: 'exact' })
      .order('draw_date', { ascending: false })
      .order('id', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({
      data: data || [],
      count,
      page,
      hasMore: (page + 1) * pageSize < (count || 0),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch data';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

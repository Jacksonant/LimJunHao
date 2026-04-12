'use client';

import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Browser-side Supabase singleton for multiplayer features (realtime + game tables).
 * Server-side API routes continue to create their own ephemeral clients.
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let cached: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (cached) return cached;

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      'Supabase env vars missing: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY',
    );
  }

  cached = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      params: {
        // Matches default; tuned higher would risk Supabase free-tier quota.
        eventsPerSecond: 20,
      },
    },
  });

  return cached;
}

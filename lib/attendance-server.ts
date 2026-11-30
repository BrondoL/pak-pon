import type { SupabaseServerClient } from './supabase/server';

/** Signed URL 1 jam untuk foto selfie; path kosong/null diabaikan. */
export async function signAttendancePhotoUrls(
  supabase: SupabaseServerClient,
  records: Array<{ id: string; photo_path: string | null }>,
): Promise<Map<string, string>> {
  const entries = await Promise.all(
    records
      .filter((r): r is { id: string; photo_path: string } => Boolean(r.photo_path))
      .map(async (r) => {
        const { data } = await supabase.storage
          .from('attendance')
          .createSignedUrl(r.photo_path, 60 * 60);
        return data?.signedUrl ? ([r.id, data.signedUrl] as const) : null;
      }),
  );
  return new Map(entries.filter((e): e is readonly [string, string] => e !== null));
}

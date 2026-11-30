import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';

const ATTENDANCE_BUCKET = 'attendance';

type AttendanceRecordDelete = {
  id: string;
  user_id: string;
  attendance_date: string;
  photo_path: string | null;
};

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const evt = newEvent('DELETE /api/attendance/records/[id]', { record_id: id });

  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.manage');
    if (!g.ok) return g.response;

    const { data: record, error: readError } = await supabase
      .from('attendance_records')
      .select('id, user_id, attendance_date, photo_path')
      .eq('id', id)
      .maybeSingle();

    if (readError) {
      tagStatus(evt, 500);
      evt.error(readError);
      return NextResponse.json({ error: readError.message }, { status: 500 });
    }
    if (!record) {
      tagStatus(evt, 404);
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    const row = record as AttendanceRecordDelete;

    // Hapus selfie dulu. Kalau storage gagal, record tetap utuh dan admin
    // bisa mencoba lagi; jangan meninggalkan record tanpa foto.
    if (row.photo_path) {
      const { error: storageError } = await supabase.storage
        .from(ATTENDANCE_BUCKET)
        .remove([row.photo_path]);
      if (storageError) {
        tagStatus(evt, 500);
        evt.warn(`attendance_photo_delete error: ${storageError.message}`);
        return NextResponse.json({ error: 'photo_delete_failed' }, { status: 500 });
      }
    }

    const { error: deleteError } = await supabase
      .from('attendance_records')
      .delete()
      .eq('id', id);

    if (deleteError) {
      tagStatus(evt, 500);
      evt.error(deleteError);
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    evt.merge({
      user_id: row.user_id,
      attendance_date: row.attendance_date,
      had_photo: Boolean(row.photo_path),
    });
    tagStatus(evt, 200);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}

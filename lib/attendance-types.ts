export type AttendanceSettings = {
  id: number;
  shift_start: string;
  tolerance_minutes: number;
  work_days: number[];
  latitude: number | null;
  longitude: number | null;
  radius_m: number;
  updated_at?: string;
};

export type AttendanceRecord = {
  id: string;
  user_id: string;
  attendance_date: string;
  check_in_at: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  distance_m: number;
  photo_path: string | null;
  is_late: boolean;
  minutes_after_start: number;
  late_minutes: number;
  needs_review: boolean;
  shift_start_snapshot: string;
  tolerance_minutes_snapshot: number;
  source: 'self' | 'correction';
  created_at: string;
  photo_url?: string | null;
  employee_name?: string;
};

export type AttendanceCorrection = {
  id: string;
  user_id: string;
  attendance_date: string;
  requested_check_in_at: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  employee_name?: string;
};

export type AttendanceAbsence = {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  type: 'izin' | 'sakit' | 'cuti' | 'lainnya';
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  employee_name?: string;
};

export type AttendanceLateDate = {
  date: string;
  check_in_at: string;
  minutes_after_start: number;
  late_minutes: number;
};

export type AttendanceEmployeeReport = {
  user_id: string;
  display_name: string;
  present_days: number;
  late_days: number;
  late_minutes: number;
  warning_days: number;
  late_dates: AttendanceLateDate[];
  absences: Array<
    Pick<AttendanceAbsence, 'type' | 'start_date' | 'end_date' | 'status'> & {
      id?: string;
      reason?: string;
      reviewed_at?: string | null;
    }
  >;
  /** Diisi halaman admin dari record bulan berjalan; RPC tidak mengembalikannya. */
  records?: AttendanceRecord[];
};

export type AttendanceMonthlyReport = {
  employees: AttendanceEmployeeReport[];
};

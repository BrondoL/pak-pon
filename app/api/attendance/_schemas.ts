import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'tanggal harus YYYY-MM-DD');
const TimeString = z.string().regex(/^\d{2}:\d{2}$/, 'jam harus HH:MM');

export const CorrectionCreateSchema = z
  .object({
    attendance_date: DateString,
    check_in_time: TimeString,
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const AbsenceCreateSchema = z
  .object({
    start_date: DateString,
    end_date: DateString,
    type: z.enum(['izin', 'sakit', 'cuti', 'lainnya']),
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((v) => v.end_date >= v.start_date, {
    message: 'tanggal selesai harus setelah tanggal mulai',
    path: ['end_date'],
  });

export const ReviewSchema = z
  .object({
    status: z.enum(['approved', 'rejected']),
    review_note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const AttendanceSettingsSchema = z
  .object({
    shift_start: TimeString,
    tolerance_minutes: z.number().int().min(0).max(120),
    work_days: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .transform((days) => Array.from(new Set(days)).sort((a, b) => a - b)),
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    radius_m: z.number().int().min(10).max(5000),
  })
  .strict()
  .refine((v) => (v.latitude === null) === (v.longitude === null), {
    message: 'latitude dan longitude harus diisi bersamaan',
    path: ['latitude'],
  });

export type CorrectionCreate = z.infer<typeof CorrectionCreateSchema>;
export type AbsenceCreate = z.infer<typeof AbsenceCreateSchema>;
export type ReviewInput = z.infer<typeof ReviewSchema>;
export type AttendanceSettingsInput = z.infer<typeof AttendanceSettingsSchema>;

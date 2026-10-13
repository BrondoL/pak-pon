import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { CookieOptions } from '@supabase/ssr';

export async function proxy(request: NextRequest) {
  let response = NextResponse.next();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[],
          headers: Record<string, string>
        ) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next();
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, val] of Object.entries(headers)) {
            response.headers.set(key, val);
          }
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;

  // Satu-satunya jalur publik yang masih lewat matcher adalah `/login`; aset
  // statis sudah dikecualikan di matcher, dan `/api/**` sengaja tidak ikut
  // (lihat catatan di `config.matcher`) — tiap route API menjaga dirinya
  // sendiri, jadi alur lama `isApi → 401` tak lagi punya pemanggil.
  if (!user && pathname !== '/login') {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  if (user && pathname === '/login') {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  // `/api/**` DIKECUALIKAN dengan sengaja. Tiap route handler sudah menjaga
  // dirinya sendiri (`guard()`/`guardSuperadmin()`/`auth.getUser()`/CRON_SECRET);
  // invarian itu dijaga test di `lib/permissions-usage.test.ts`. Proxy Next 16
  // jalan di runtime Node dan dibilling sebagai Fluid Active CPU per invocation,
  // jadi membiarkannya menyentuh /api = satu invocation + satu auth round-trip
  // ekstra untuk SETIAP request API — mahal untuk yang di-polling terus-menerus
  // (mis. `/api/monitor` tiap 15 detik dari papan monitor).
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest|txt)$).*)'],
};

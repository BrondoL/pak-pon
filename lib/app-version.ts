import pkg from '../package.json';

/**
 * Versi rilis. Sumbernya `package.json` supaya footer, build, dan tag git
 * memakai angka yang sama: naikkan `version`, commit, lalu buat tag
 * `v<version>` pada commit itu.
 */
export const APP_VERSION: string = pkg.version;

/** SHA pendek deployment Vercel; null saat dev lokal. */
export const COMMIT_SHA_SHORT: string | null =
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null;

/** 'production' | 'preview' | 'development' | null. */
export const DEPLOY_ENV: string | null = process.env.VERCEL_ENV ?? null;

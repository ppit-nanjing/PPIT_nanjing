"use server";

import { AuthError } from "next-auth";
import { eq, sql } from "drizzle-orm";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { db } from "@/db";
import { users } from "@/db/schema";
import { LOGIN_REMEMBER_COOKIE, signIn } from "@/auth";
import { hashPassword } from "@/lib/password";
import { safeRedirect } from "@/lib/safe-redirect";
import { sendEmail } from "@/lib/email";
import { renderMembershipEmail, renderMembershipEmailText } from "@/lib/membership-email";
import { createResetToken, consumeResetToken, purgeExpiredResetTokens } from "@/lib/password-reset";
import { canReceivePasswordReset } from "@/lib/password-reset-rules";
import type { TKey } from "@/lib/i18n/dictionaries/id";
import { suggestEmailFix } from "@/lib/email-typo";

// Carries a dictionary KEY, not a finished sentence: this runs on the server
// where the request locale is known but the dictionary is not the natural
// place to reach for, and <CredentialForm> already has useT() to render it.
export type AuthFormState = {
  errorKey?: TKey;
  vars?: Record<string, string | number>;
  // Dipakai alur "lupa password": permintaan diproses (pesannya selalu generik
  // supaya tidak membocorkan apakah email terdaftar).
  done?: boolean;
};

// Minimal, non-pedantic email shape check - enough to reject obvious junk
// without inventing a strict RFC validator.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

function deriveName(email: string): string {
  const local = email.split("@")[0] || "Nanjinger";
  const parts = local.split(/[._-]+/).filter(Boolean);
  const pretty = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
  return pretty || "Nanjinger";
}

// Email/password sign-UP: create a local account, then auto sign-in.
export async function signUpWithPassword(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!EMAIL_RE.test(email)) return { errorKey: "auth.errEmailInvalid" };
  // Domain yang pasti salah ketik (mis. gmail.con) ditolak: akun dengan email
  // begini tidak pernah menerima email apa pun dan berujung akun ganda.
  const emailFix = suggestEmailFix(email);
  if (emailFix) return { errorKey: "auth.errEmailTypo", vars: { suggestion: emailFix } };
  if (password.length < MIN_PASSWORD) return { errorKey: "auth.errPasswordShort", vars: { n: MIN_PASSWORD } };
  if (password !== confirm) return { errorKey: "auth.errConfirmMismatch" };

  const [existing] = await db
    .select({ id: users.id, passwordHash: users.passwordHash, status: users.status })
    .from(users)
    .where(eq(users.email, email));

  // Respect the existing unique(email) constraint rather than creating a
  // second row:
  //  - an invited account (no passwordHash yet, status "invited") is CLAIMED:
  //    set its passwordHash + flip to active on the same row so the person who
  //    was invited can sign in with a password they choose.
  //  - an existing Google-OAuth-only account (no passwordHash, already active)
  //    is told to sign in with Google.
  //  - an account that already has a password is told to sign in.
  if (existing) {
    if (existing.passwordHash) return { errorKey: "auth.errEmailTaken" };
    if (existing.status !== "invited") {
      return { errorKey: "auth.errEmailGoogle" };
    }
    const passwordHash = await hashPassword(password);
    await db
      .update(users)
      .set({ passwordHash, status: "active", name: deriveName(email) })
      .where(eq(users.id, existing.id));
  } else {
    const passwordHash = await hashPassword(password);
    await db.insert(users).values({ email, name: deriveName(email), passwordHash });
  }

  // Sign the new account in via the same credentials path.
  const returnTo = safeRedirect(String(formData.get("returnTo") ?? ""));
  const result = await credentialsSignIn({ email, password });
  if (result !== "ok") return { errorKey: "auth.errAutoSignIn" };
  redirect(returnTo);
}

// signIn() with redirect:false sets the session cookie via cookies().set() and
// returns the resolved URL string WITHOUT throwing NEXT_REDIRECT. That matters:
// on Next.js 16, catching signIn()'s own redirect() in a try block and letting
// it propagate (even via unstable_rethrow) drops the Set-Cookie it queued a
// line earlier, so the browser lands on returnTo with no session and the navbar
// still shows "Login". Here the redirect() happens in the CALLER, outside any
// try, so the cookie survives. A failed credential sign-in comes back as a URL
// carrying `error=` (the sign-in page + CredentialsSignin code).
async function credentialsSignIn(
  fields: Record<string, string>
): Promise<"ok" | "bad-credentials"> {
  try {
    const url = await signIn("credentials", { ...fields, redirect: false });
    if (typeof url === "string" && /[?&]error=/.test(url)) return "bad-credentials";
    // Sesi baru mengubah render SELURUH layout: navbar dan HelpCenter membaca
    // auth() di src/app/layout.tsx. Tanpa ini, redirect() di pemanggil hanya
    // navigasi klien dan bisa memakai payload `/` hasil prefetch saat
    // pengunjung masih anonim - navbar tetap "Login" (tab chat juga mati)
    // sampai halaman dimuat ulang. revalidatePath di dalam Server Action
    // membatalkan cache router klien, jadi payload-nya diambil ulang lengkap
    // dengan cookie sesi yang baru saja di-set.
    revalidatePath("/", "layout");
    return "ok";
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AuthError) return "bad-credentials";
    throw error;
  }
}

// Email/password sign-IN: delegate to the Credentials provider (throws a
// redirect on success, which Next handles; wrong creds throw AuthError).
export async function signInWithPassword(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { errorKey: "auth.errCredentialsRequired" };

  const returnTo = safeRedirect(String(formData.get("returnTo") ?? ""));
  const remember = formData.get("remember") === "true" ? "true" : "false";
  // See credentialsSignIn(): redirect happens here, outside the try, so the
  // session cookie signIn() just set is not dropped by Next 16.
  const result = await credentialsSignIn({ email, password, remember });
  if (result !== "ok") return { errorKey: "auth.errCredentialsWrong" };
  redirect(returnTo);
}

export async function signInWithGoogle(formData: FormData) {
  const returnTo = safeRedirect(String(formData.get("returnTo") ?? ""));
  const cookieStore = await cookies();
  cookieStore.set(LOGIN_REMEMBER_COOKIE, formData.get("remember") === "true" ? "true" : "false", {
    httpOnly: true,
    maxAge: 15 * 60,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  await signIn("google", { redirectTo: returnTo });
}

async function requestOrigin(): Promise<string> {
  // Prefer the configured public site URL so reset links always point at the
  // real domain; forwarded headers are only a fallback (e.g. Vercel previews).
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : "";
}

// Cooldown per alamat email untuk permintaan reset. Best-effort (Map in-memory
// per instance Lambda, sama caveat-nya seperti throttle sign-in di auth.ts) -
// cukup untuk mencegah satu orang membombardir inbox korban / menghabiskan
// kuota harian Gmail lewat form yang responsnya selalu sama.
const RESET_COOLDOWN_MS = 90 * 1000;
const lastResetRequest = new Map<string, number>();

// Minta tautan reset password. Responsnya SELALU sama ("cek email") apa pun
// hasilnya - tidak membocorkan apakah alamat itu terdaftar atau akun Google.
export async function requestPasswordReset(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { errorKey: "auth.errEmailInvalid" };

  const last = lastResetRequest.get(email) ?? 0;
  if (Date.now() - last < RESET_COOLDOWN_MS) return { done: true };
  lastResetRequest.set(email, Date.now());

  try {
    await purgeExpiredResetTokens();
    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        passwordHash: users.passwordHash,
        emailVerified: users.emailVerified,
      })
      .from(users)
      .where(eq(users.email, email));

    // Akun Google-only yang emailnya sudah terverifikasi ikut dilayani: tanpa
    // ini mereka tidak punya jalan sama sekali untuk memasang password. Akun
    // yang tidak berhak tidak dikirimi apa pun - pesan generik menutupinya.
    if (user && canReceivePasswordReset(user)) {
      const token = await createResetToken(user.id);
      const link = `${await requestOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
      const heading = "Reset password akun PPIT Nanjing";
      const body = [
        `Halo ${user.name ?? "Anggota"},`,
        "Kami menerima permintaan untuk mengganti password akun kamu. Klik tombol di bawah untuk membuat password baru. Tautan ini berlaku 1 jam.",
        "Kalau kamu tidak meminta ini, abaikan saja email ini. Password kamu tidak berubah.",
      ].join("\n\n");
      await sendEmail({
        to: email,
        subject: heading,
        html: renderMembershipEmail({
          heading,
          body,
          ctaLabel: "Buat password baru",
          ctaUrl: link,
          footerNote: "Email ini dikirim otomatis oleh sistem akun PPIT Nanjing. Jangan teruskan tautan di atas ke siapa pun.",
        }),
        text: renderMembershipEmailText({
          heading,
          body,
          ctaLabel: "Buat password baru",
          ctaUrl: link,
          footerNote: "Email ini dikirim otomatis oleh sistem akun PPIT Nanjing. Jangan teruskan tautan di atas ke siapa pun.",
        }),
      });
    }
  } catch (err) {
    // Jangan bocorkan kegagalan internal lewat pesan berbeda - tetap "done".
    console.error("[auth] password reset request failed:", err);
  }

  return { done: true };
}

// Selesaikan reset: token + password baru -> set passwordHash, lalu ke /login.
export async function completePasswordReset(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const token = String(formData.get("token") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!token) return { errorKey: "auth.errResetInvalid" };
  if (password.length < MIN_PASSWORD) return { errorKey: "auth.errPasswordShort", vars: { n: MIN_PASSWORD } };
  if (password !== confirm) return { errorKey: "auth.errConfirmMismatch" };

  const userId = await consumeResetToken(token);
  if (!userId) return { errorKey: "auth.errResetInvalid" };

  const passwordHash = await hashPassword(password);
  // status: kalau akun masih "invited" (mustahil di jalur ini, tapi murah), jadi
  // aktif. Akun aktif tidak berubah statusnya.
  // Tautan reset dikirim ke email akunnya dan baru saja dipakai, jadi ini bukti
  // pemilik kotak surat: tandai email terverifikasi (kalau belum). Dipakai saat
  // Google ditautkan nanti - password yang email-nya sudah terbukti tidak dibuang.
  await db
    .update(users)
    .set({ passwordHash, status: "active", emailVerified: sql`coalesce(${users.emailVerified}, now())` })
    .where(eq(users.id, userId));

  // Sesi lama berbasis JWT dan tidak bisa dicabut dari sini - risiko kecil,
  // token reset sudah dikonsumsi dan hanya berlaku 1 jam. Arahkan ke login.
  redirect("/login?reset=1");
}

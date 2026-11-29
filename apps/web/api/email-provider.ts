/**
 * Email delivery for the VAULTORA email verification backend
 * (`POST /api/email-otp`, see `email-otp-handler.ts`).
 *
 * `ResendEmailProvider` sends through the official Resend SDK
 * (`resend` npm package). The API key comes from the `RESEND_API_KEY`
 * env var; `createEmailProvider()` returns `null` when it is unset,
 * and the handler then answers `send`/`resend` with
 * 503 `email_not_configured` and stores nothing.
 *
 * Email content (`buildVerificationEmail`, pure and unit-testable):
 *  - the 6-digit code, valid for 5 minutes
 *  - the wallet's public contract address (a `C…` address is public
 *    information, safe to include)
 *  - "Never share this code" / "If you did not request this, ignore it"
 *  - a clear line that email alone cannot restore the wallet and that
 *    the email contains no keys or secrets
 *  - an "Open VAULTORA" link when `APP_BASE_URL` is set
 *  - never any private key, seed phrase, or secret (there are none to
 *    include — the code is the only secret, and it is single-use)
 *
 * The sender defaults to `Vaultora <no-reply@vaultora.priceshield.web.id>`
 * (a verified domain); `RESEND_FROM_EMAIL` overrides when set.
 */
import { Resend } from "resend";

// `process` is declared locally so this file typechecks under the app's
// tsconfig, which does not include `@types/node` (same as relayer-handler).
declare const process: { env: Record<string, string | undefined> };

export const DEFAULT_FROM_EMAIL = "Vaultora <no-reply@vaultora.priceshield.web.id>";
export const VERIFICATION_EMAIL_SUBJECT = "Your VAULTORA verification code";

export interface EmailProvider {
  sendVerificationCode(email: string, code: string, contractId: string): Promise<void>;
}

export interface VerificationEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Accept only http(s) base URLs for the "Open VAULTORA" link. */
function appLink(appBaseUrl: string | undefined): string | null {
  const url = appBaseUrl?.trim();
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return url;
}

/**
 * Build the verification email. Pure: no I/O, no secrets beyond the
 * one-time code passed in (which the caller generated and hashed).
 */
export function buildVerificationEmail(
  email: string,
  code: string,
  contractId: string,
  from: string = DEFAULT_FROM_EMAIL,
  appBaseUrl?: string,
): VerificationEmail {
  const subject = VERIFICATION_EMAIL_SUBJECT;
  const link = appLink(appBaseUrl);
  const text =
    `Your VAULTORA verification code is: ${code}\n\n` +
    `It is valid for 5 minutes.\n\n` +
    `Wallet: ${contractId}\n\n` +
    `Never share this code with anyone. VAULTORA will never ask you for it.\n` +
    `If you did not request this code, you can safely ignore this email.\n\n` +
    `This email alone cannot restore your wallet, and it contains no keys ` +
    `or secrets. Keep your passkey and your recovery backup safe.` +
    (link ? `\n\nOpen VAULTORA: ${link}` : "");
  const html =
    `<p>Your VAULTORA verification code is:</p>` +
    `<p style="font-size: 28px; font-weight: bold; letter-spacing: 4px;">${code}</p>` +
    `<p>It is valid for 5 minutes.</p>` +
    `<p>Wallet: <code>${contractId}</code></p>` +
    `<p>Never share this code with anyone. VAULTORA will never ask you for it.</p>` +
    `<p>If you did not request this code, you can safely ignore this email.</p>` +
    `<p>This email alone cannot restore your wallet, and it contains no keys or secrets. ` +
    `Keep your passkey and your recovery backup safe.</p>` +
    (link ? `<p><a href="${link}">Open VAULTORA</a></p>` : "");
  return { from, to: email, subject, text, html };
}

export class ResendEmailProvider implements EmailProvider {
  private readonly client: Resend;
  private readonly from: string;
  private readonly appBaseUrl?: string;

  constructor(apiKey: string, from: string = DEFAULT_FROM_EMAIL, appBaseUrl?: string) {
    this.client = new Resend(apiKey);
    this.from = from;
    this.appBaseUrl = appBaseUrl;
  }

  async sendVerificationCode(email: string, code: string, contractId: string): Promise<void> {
    const message = buildVerificationEmail(email, code, contractId, this.from, this.appBaseUrl);
    let result: Awaited<ReturnType<typeof this.client.emails.send>>;
    try {
      // The SDK returns `{ data, error }` instead of throwing on API
      // errors, so the error must be checked explicitly.
      result = await this.client.emails.send({
        from: message.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch {
      throw new Error("The email service did not respond. Try again.");
    }
    if (result.error) {
      // Do not echo the provider error body: it can contain account details.
      const status = result.error.statusCode ?? "unknown";
      throw new Error(`The email service rejected the message (status ${status}). Try again.`);
    }
  }
}

/**
 * Build the provider from the environment, or `null` when email is not
 * configured. `env` is injectable for tests.
 */
export function createEmailProvider(
  env: Record<string, string | undefined> = process.env,
): EmailProvider | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  const from = env.RESEND_FROM_EMAIL?.trim() || DEFAULT_FROM_EMAIL;
  const appBaseUrl = env.APP_BASE_URL?.trim() || undefined;
  return new ResendEmailProvider(apiKey, from, appBaseUrl);
}

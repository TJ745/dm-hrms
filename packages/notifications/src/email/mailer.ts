import { createTransport } from "nodemailer";
import type Mail from "nodemailer/lib/mailer";

export type SmtpConfig = {
  host: string;
  port: number;
  /** true for implicit TLS (465). With false, STARTTLS is required except on localhost (Mailpit). */
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
};

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Arabic messages are sent right-to-left; the HTML part carries dir and lang. */
  lang: "ar" | "en";
};

export type Mailer = { send(message: EmailMessage): Promise<{ messageId: string }> };

const isLocal = (host: string) => host === "localhost" || host === "127.0.0.1";

/** SMTP mailer (Nodemailer). The worker sends email; web code only enqueues it (ARCHITECTURE §12). */
export function createMailer(config: SmtpConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && !isLocal(config.host),
    auth: config.user ? { user: config.user, pass: config.password ?? "" } : undefined,
  });
  return fromTransport(transport, config.from);
}

/** Wraps any Nodemailer transport (tests use the JSON transport). */
export function fromTransport(transport: Mail, from: string): Mailer {
  return {
    async send({ to, subject, text, html, lang }) {
      const info = await transport.sendMail({
        from,
        to,
        subject,
        text,
        html,
        headers: { "Content-Language": lang },
      });
      return { messageId: String(info.messageId) };
    },
  };
}

import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { env } from "../env.js";
import { ses } from "./aws.js";

/// Email goes out through Amazon SES, from an address on a domain verified there
/// (no-reply@diaclassical.org). It is off unless SEND_EMAIL=true, on purpose: with
/// AWS credentials on a laptop, a development run would otherwise email real
/// parents. When off, the message is logged and the in-app notification still
/// appears, so nothing silently fails.
export interface Mail {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

export async function sendMail(mail: Mail, log: { info: (o: unknown, m: string) => void }) {
  if (env.SEND_EMAIL !== "true") {
    log.info({ to: mail.to, subject: mail.subject }, "email not enabled; logging instead");
    return { sent: false };
  }

  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: env.MAIL_FROM,
      Destination: { ToAddresses: Array.isArray(mail.to) ? mail.to : [mail.to] },
      Content: {
        Simple: {
          Subject: { Data: mail.subject, Charset: "UTF-8" },
          Body: {
            Text: { Data: mail.text, Charset: "UTF-8" },
            ...(mail.html ? { Html: { Data: mail.html, Charset: "UTF-8" } } : {}),
          },
        },
      },
    }),
  );
  return { sent: true };
}

/// Plain, narrow, and readable in any client — a digest is a list someone skims
/// on a phone between classes, not a newsletter.
export function digestHtml(options: {
  heading: string;
  intro: string;
  items: { title: string; detail: string }[];
  linkText: string;
  linkUrl: string;
}) {
  const rows = options.items
    .map(
      (item) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0">` +
        `<div style="font-weight:600;color:#0f172a">${escapeHtml(item.title)}</div>` +
        `<div style="color:#475569;font-size:14px">${escapeHtml(item.detail)}</div>` +
        `</td></tr>`,
    )
    .join("");

  return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
<tr><td><h1 style="margin:0 0 4px;font-size:18px;color:#0f172a">${escapeHtml(options.heading)}</h1>
<p style="margin:0 0 16px;color:#475569;font-size:14px">${escapeHtml(options.intro)}</p></td></tr>
${rows}
<tr><td style="padding-top:20px">
<a href="${options.linkUrl}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">${escapeHtml(options.linkText)}</a>
</td></tr></table></td></tr></table></body></html>`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

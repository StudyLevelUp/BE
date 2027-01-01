import { UiLanguage } from '../../generated/prisma/enums';
import type { MailMessage } from './mail.service';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One plain card; inline styles, because mail programs ignore the rest. */
function layout(title: string, paragraphs: string[], centre: string): string {
  const text = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6">${escapeHtml(p)}</p>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f8f8f5;color:#14140f;font-family:Arial,sans-serif">
<div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border:1px solid #deded6;border-radius:6px">
<p style="margin:0 0 24px;font-size:18px;font-weight:bold">elearner.lk</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(title)}</h1>
${centre}${text}</div></body></html>`;
}

interface Copy {
  subject: string;
  title: string;
  body: string[];
}

/** The 6-digit code that proves the email address of a new student. */
export function signupCodeMail(
  to: string,
  code: string,
  minutes: number,
  language: UiLanguage,
): MailMessage {
  const copy: Copy =
    language === UiLanguage.EN
      ? {
          subject: `${code} is your eLearner code`,
          title: 'Your sign-up code',
          body: [
            `Type this code on the sign-up page. It works for ${minutes} minutes.`,
            'Do not share it with anyone. If you did not ask for it, you can ignore this email.',
          ],
        }
      : {
          subject: `${code} ඔබේ eLearner කේතයයි`,
          title: 'ඔබේ ලියාපදිංචි කේතය',
          body: [
            `ලියාපදිංචි වන පිටුවේ මේ කේතය ටයිප් කරන්න. එය විනාඩි ${minutes}ක් වැඩ කරනවා.`,
            'මේ කේතය කාටවත් දෙන්න එපා. ඔබ මෙය ඉල්ලුවේ නැත්නම්, මේ ඊමේල් එක ගණන් ගන්න එපා.',
          ],
        };
  return {
    to,
    subject: copy.subject,
    text: [copy.title, code, ...copy.body].join('\n\n'),
    html: layout(
      copy.title,
      copy.body,
      `<p style="margin:0 0 20px;padding:16px;background:#ffd21f;border-radius:6px;font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center">${code}</p>`,
    ),
    logSummary: 'sign-up code',
  };
}

/** The link that opens the "new password" page. */
export function passwordResetMail(
  to: string,
  link: string,
  minutes: number,
  language: UiLanguage,
): MailMessage {
  const english = language === UiLanguage.EN;
  const copy: Copy = english
    ? {
        subject: 'Set a new eLearner password',
        title: 'Set a new password',
        body: [
          `This link works once, for ${minutes} minutes.`,
          'If you did not ask for it, you can ignore this email. Your password stays the same.',
        ],
      }
    : {
        subject: 'අලුත් eLearner මුරපදයක් දාන්න',
        title: 'අලුත් මුරපදයක් දාන්න',
        body: [
          `මේ සබැඳිය වැඩ කරන්නේ එක පාරයි, විනාඩි ${minutes}ක් ඇතුළත.`,
          'ඔබ මෙය ඉල්ලුවේ නැත්නම්, මේ ඊමේල් එක ගණන් ගන්න එපා. ඔබේ මුරපදය වෙනස් වෙන්නේ නැහැ.',
        ],
      };
  const button = english ? 'Set a new password' : 'අලුත් මුරපදයක් දාන්න';
  return {
    to,
    subject: copy.subject,
    text: [copy.title, link, ...copy.body].join('\n\n'),
    html: layout(
      copy.title,
      copy.body,
      `<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 22px;background:#ffd21f;border-radius:6px;color:#14140f;font-size:16px;font-weight:bold;text-decoration:none">${button}</a></p>`,
    ),
    logSummary: 'password reset link',
  };
}

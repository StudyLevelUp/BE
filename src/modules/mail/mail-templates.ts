import { UiLanguage } from '../../generated/prisma/enums';
import type { MailMessage } from './mail.service';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SUPPORT_EMAIL = 'info@elearner.lk';
const INK = '#14140f';
const MUTED = '#5f5f57';
const FONT =
  "font-family:'Helvetica Neue',Helvetica,Arial,'Noto Sans Sinhala','Nirmala UI','Iskoola Pota',sans-serif";

interface Copy {
  subject: string;
  title: string;
  /** What to do, above the code or the button. */
  intro: string;
  /** How long it works, under the code or the button. */
  expiry: string;
  /** For someone who did not ask for the email. */
  ignore: string;
}

interface Layout {
  copy: Copy;
  language: UiLanguage;
  /** The student site, where the logo picture is. */
  siteUrl: string;
  /** The code or the button (HTML). */
  action: string;
}

/**
 * One white card: logo, title, one line, the code or button, and small print.
 * Tables and a style on every text, because mail programs ignore style sheets
 * and some put their own fonts and colours on plain headings and paragraphs.
 */
function layout({ copy, language, siteUrl, action }: Layout): string {
  const english = language === UiLanguage.EN;
  const site = escapeHtml(siteUrl);
  const help = english ? 'Need help?' : 'උදව් ඕනෑද?';
  const about = english
    ? 'A/L video lessons and past-paper practice'
    : 'උසස් පෙළ වීඩියෝ පාඩම් සහ පසුගිය ප්‍රශ්න පත්‍ර';
  const text = (size: number, colour: string) =>
    `${FONT};font-size:${size}px;line-height:1.6;color:${colour}`;
  return `<!doctype html>
<html lang="${english ? 'en' : 'si'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f8f8f5">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(copy.expiry)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f8f8f5">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
<tr><td bgcolor="#ffffff" style="padding:36px 32px;border:1px solid #e4e4dc;border-radius:6px">
<a href="${site}" style="${FONT};font-size:20px;font-weight:bold;color:${INK};text-decoration:none"><img src="${site}/email-logo.png" width="152" height="24" alt="elearner.lk" style="display:block;border:0"></a>
<h1 style="margin:32px 0 8px;${FONT};font-size:24px;line-height:1.35;font-weight:bold;color:${INK}">${escapeHtml(copy.title)}</h1>
<p style="margin:0 0 24px;${text(16, INK)}">${escapeHtml(copy.intro)}</p>
${action}
<p style="margin:16px 0 0;${text(14, MUTED)}">${escapeHtml(copy.expiry)}</p>
<p style="margin:28px 0 0;padding:20px 0 0;border-top:1px solid #e4e4dc;${text(14, MUTED)}">${escapeHtml(copy.ignore)}</p>
</td></tr>
<tr><td align="center" style="padding:20px 16px 0;${text(13, MUTED)}">
${about}<br>
${help} <a href="mailto:${SUPPORT_EMAIL}" style="color:${MUTED};text-decoration:underline">${SUPPORT_EMAIL}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** The same message for mail programs that show text only. */
const plainText = (copy: Copy, action: string): string =>
  [copy.title, copy.intro, action, copy.expiry, copy.ignore, `eLearner · ${SUPPORT_EMAIL}`].join(
    '\n\n',
  );

/** The 6-digit code that proves the email address of a new student. */
export function signupCodeMail(
  to: string,
  code: string,
  minutes: number,
  language: UiLanguage,
  siteUrl: string,
): MailMessage {
  const copy: Copy =
    language === UiLanguage.EN
      ? {
          subject: `${code} is your eLearner code`,
          title: 'Confirm your email',
          intro: 'Enter this code on the sign-up page to create your account.',
          expiry: `The code works for ${minutes} minutes. Do not share it with anyone.`,
          ignore: "Didn't ask for this code? You can ignore this email.",
        }
      : {
          subject: `${code} ඔබේ eLearner කේතයයි`,
          title: 'ඔබේ ඊමේල් එක තහවුරු කරන්න',
          intro: 'ගිණුම හදන්න ලියාපදිංචි වන පිටුවේ මේ කේතය ටයිප් කරන්න.',
          expiry: `කේතය විනාඩි ${minutes}ක් වැඩ කරනවා. එය කාටවත් දෙන්න එපා.`,
          ignore: 'ඔබ මේ කේතය ඉල්ලුවේ නැද්ද? එහෙනම් මේ ඊමේල් එක ගණන් ගන්න එපා.',
        };
  return {
    to,
    subject: copy.subject,
    text: plainText(copy, code),
    html: layout({
      copy,
      language,
      siteUrl,
      // The last digit has the same space after it as the others; the left padding evens it out.
      action: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#f8f8f5" style="padding:20px 0 20px 10px;border:1px solid #e4e4dc;border-radius:6px;${FONT};font-size:34px;line-height:1.2;font-weight:bold;letter-spacing:10px;color:${INK}">${code}</td></tr></table>`,
    }),
    logSummary: 'sign-up code',
  };
}

/** The link that opens the "new password" page. */
export function passwordResetMail(
  to: string,
  link: string,
  minutes: number,
  language: UiLanguage,
  siteUrl: string,
): MailMessage {
  const english = language === UiLanguage.EN;
  const copy: Copy = english
    ? {
        subject: 'Set a new eLearner password',
        title: 'Set a new password',
        intro: 'Use this button to choose a new password for your account.',
        expiry: `The button works once, for ${minutes} minutes.`,
        ignore:
          "Didn't ask for a new password? You can ignore this email. Your password stays the same.",
      }
    : {
        subject: 'අලුත් eLearner මුරපදයක් දාන්න',
        title: 'අලුත් මුරපදයක් දාන්න',
        intro: 'ඔබේ ගිණුමට අලුත් මුරපදයක් තෝරන්න මේ බොත්තම ඔබන්න.',
        expiry: `බොත්තම වැඩ කරන්නේ එක පාරයි, විනාඩි ${minutes}ක් ඇතුළත.`,
        ignore:
          'ඔබ අලුත් මුරපදයක් ඉල්ලුවේ නැද්ද? එහෙනම් මේ ඊමේල් එක ගණන් ගන්න එපා. ඔබේ මුරපදය වෙනස් වෙන්නේ නැහැ.',
      };
  const button = english ? 'Set a new password' : 'අලුත් මුරපදයක් දාන්න';
  return {
    to,
    subject: copy.subject,
    text: plainText(copy, link),
    html: layout({
      copy,
      language,
      siteUrl,
      action: `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#ffd21f" style="border-radius:6px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 24px;${FONT};font-size:16px;line-height:1.25;font-weight:bold;color:${INK};text-decoration:none">${button}</a></td></tr></table>`,
    }),
    logSummary: 'password reset link',
  };
}

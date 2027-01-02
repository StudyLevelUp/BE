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

const INVITE_POINTS = [
  ['Ask inside the video', 'Your question appears at the moment you choose.'],
  ['Add past-paper questions', 'Students practise with real A/L questions.'],
  ['Set your own price', 'Or make the course free.'],
  ['See how students answer', 'You know which questions they get wrong.'],
] as const;

const INVITE_STEPS = [
  'Choose your password.',
  'Add your qualification. Our team checks it.',
  'Make your first course.',
] as const;

/**
 * The invitation of a new tutor, in English. It has its own layout: a yellow
 * top with the drawing of the front page. The two halves of the top are
 * inline blocks, so they go under each other on a phone without a style sheet;
 * Outlook for Windows gets the table in the `mso` comments instead.
 */
export function tutorInviteMail(
  to: string,
  link: string,
  expiresAt: Date,
  siteUrl: string,
): MailMessage {
  const site = escapeHtml(siteUrl);
  const href = escapeHtml(link);
  const date = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'long',
    timeZone: 'Asia/Colombo',
  }).format(expiresAt);
  const subject = "You're invited to teach on eLearner";
  const title = 'Teach A/L students across Sri Lanka';
  const intro =
    'We would like you to join eLearner as a tutor. You make the video lessons, and students learn from them at their own pace.';
  const expiry = `This invitation is only for you. It works once, until ${date}.`;
  const ignore = "Don't know why you got this? You can ignore this email.";
  const text = (size: number, colour: string) =>
    `${FONT};font-size:${size}px;line-height:1.55;color:${colour}`;
  const row = (left: string, right: string) =>
    `<tr><td width="36" valign="top" style="padding:0 0 14px">${left}</td><td valign="top" style="padding:0 0 14px;${text(16, INK)}">${right}</td></tr>`;
  const points = INVITE_POINTS.map(([name, detail]) =>
    row(
      `<div style="width:12px;height:12px;margin:7px 0 0;background:#ffd21f;border-radius:2px;font-size:0;line-height:0">&nbsp;</div>`,
      `<b>${name}</b><br><span style="color:${MUTED}">${detail}</span>`,
    ),
  ).join('');
  const steps = INVITE_STEPS.map((step, i) =>
    row(`<b style="${text(16, INK)}">${i + 1}.</b>`, step),
  ).join('');
  const heading = (value: string) =>
    `<h2 style="margin:0 0 16px;${FONT};font-size:18px;line-height:1.35;font-weight:bold;color:${INK}">${value}</h2>`;
  const table =
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#f8f8f5">
<div style="display:none;max-height:0;overflow:hidden">Make your own video courses for A/L students. Your invitation works until ${date}.</div>
${table} bgcolor="#f8f8f5">
<tr><td align="center" style="padding:32px 12px">
${table} style="max-width:600px">
<tr><td bgcolor="#ffffff" style="border:1px solid #e4e4dc;border-radius:6px;overflow:hidden">
${table}>
<tr><td style="padding:24px 32px"><a href="${site}" style="${FONT};font-size:20px;font-weight:bold;color:${INK};text-decoration:none"><img src="${site}/email-logo.png" width="152" height="24" alt="elearner.lk" style="display:block;border:0"></a></td></tr>
<tr><td align="center" bgcolor="#ffd21f" style="padding:12px 16px 20px;font-size:0">
<!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="346" valign="middle"><![endif]-->
<div style="display:inline-block;width:100%;max-width:346px;vertical-align:middle;text-align:left">
<div style="padding:20px 16px">
<p style="margin:0 0 10px;${text(15, INK)}">You're invited</p>
<h1 style="margin:0;${FONT};font-size:32px;line-height:1.18;font-weight:bold;letter-spacing:-0.5px;color:${INK}">${title}</h1>
</div>
</div><!--[if mso]></td><td width="220" valign="middle"><![endif]--><div style="display:inline-block;width:100%;max-width:220px;vertical-align:middle">
<img src="${site}/email-invite.png" width="200" height="237" alt="" style="display:inline-block;border:0">
</div>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
<tr><td style="padding:32px 32px 28px">
<p style="margin:0 0 24px;${text(17, INK)}">${intro}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${INK}" style="border-radius:6px"><a href="${href}" style="display:inline-block;padding:16px 28px;${FONT};font-size:16px;line-height:1.25;font-weight:bold;color:#ffffff;text-decoration:none">Accept invitation</a></td></tr></table>
<p style="margin:14px 0 0;${text(14, MUTED)}">${expiry}</p>
</td></tr>
<tr><td style="padding:0 32px"><div style="border-top:1px solid #e4e4dc;font-size:0;line-height:0">&nbsp;</div></td></tr>
<tr><td style="padding:28px 32px 14px">
${heading('What you can do')}
${table}>${points}</table>
</td></tr>
<tr><td style="padding:0 32px"><div style="border-top:1px solid #e4e4dc;font-size:0;line-height:0">&nbsp;</div></td></tr>
<tr><td style="padding:28px 32px 14px">
${heading('How to start')}
${table}>${steps}</table>
</td></tr>
<tr><td bgcolor="#f8f8f5" style="padding:20px 32px;border-top:1px solid #e4e4dc;${text(14, MUTED)}">
Button not working? Open this link:<br>
<a href="${href}" style="color:${MUTED};text-decoration:underline;word-break:break-all">${href}</a>
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:20px 16px 0;${text(13, MUTED)}">
${ignore}<br>
Questions? <a href="mailto:${SUPPORT_EMAIL}" style="color:${MUTED};text-decoration:underline">${SUPPORT_EMAIL}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return {
    to,
    subject,
    text: [
      title,
      intro,
      `Accept invitation:\n${link}`,
      expiry,
      `What you can do\n${INVITE_POINTS.map(([name, detail]) => `- ${name}. ${detail}`).join('\n')}`,
      `How to start\n${INVITE_STEPS.map((step, i) => `${i + 1}. ${step}`).join('\n')}`,
      ignore,
      `eLearner · ${SUPPORT_EMAIL}`,
    ].join('\n\n'),
    html,
    logSummary: 'tutor invitation',
  };
}

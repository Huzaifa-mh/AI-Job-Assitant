const { google } = require('googleapis');
const { getValidAccessToken, forceRefreshAccessToken } = require('./gmailTokenService');

const JOB_EMAIL_QUERY = 'subject:(application OR interview OR offer OR candidate OR status OR job)';
const MAX_RESULTS = 15;
const BODY_CHAR_CAP = 3000; // per-email cap on what gets forwarded to the AI classifier

const buildClient = (accessToken) => {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.gmail({ version: 'v1', auth });
};

const isGmailAuthError = (error) => Number(error?.code) === 401 || error?.response?.status === 401;

// Runs a Gmail-API-calling function, retrying once with a forcibly refreshed access
// token if Gmail rejects it with 401 — covers a token externally revoked/clock skew,
// which the proactive expiry check in getValidAccessToken can't catch ahead of time.
const withGmailRetry = async (userId, fn) => {
  let accessToken = await getValidAccessToken(userId);
  if (!accessToken) {
    const err = new Error('Gmail account not connected. Please connect Gmail first.');
    err.statusCode = 428;
    throw err;
  }

  try {
    return await fn(buildClient(accessToken));
  } catch (error) {
    if (!isGmailAuthError(error)) throw error;

    try {
      accessToken = await forceRefreshAccessToken(userId);
    } catch (refreshError) {
      const err = new Error('Gmail authorization expired. Please reconnect your Gmail account.');
      err.statusCode = 401;
      throw err;
    }

    return await fn(buildClient(accessToken));
  }
};

const decodeBase64Url = (data) => Buffer.from(data, 'base64url').toString('utf8');

// Walks a Gmail message payload (which can be arbitrarily nested multipart) to find
// readable text — prefers text/plain, falls back to a tag-stripped text/html.
const extractBody = (payload) => {
  if (!payload) return '';

  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  const parts = payload.parts || [];

  const plain = parts.find(p => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return decodeBase64Url(plain.body.data);

  const html = parts.find(p => p.mimeType === 'text/html' && p.body?.data);
  if (html) return decodeBase64Url(html.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  for (const part of parts) {
    if (part.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
  }

  return '';
};

const getHeader = (headers, name) =>
  headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || null;

// Fetches the latest job-related messages: sender, subject, date, and body text.
const listJobEmails = (userId) => withGmailRetry(userId, async (gmail) => {
  const listRes = await gmail.users.messages.list({
    userId:     'me',
    q:          JOB_EMAIL_QUERY,
    maxResults: MAX_RESULTS,
  });

  const messages = listRes.data.messages || [];

  return Promise.all(messages.map(async ({ id }) => {
    const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
    const headers = data.payload?.headers;

    return {
      id,
      sender:  getHeader(headers, 'From'),
      subject: getHeader(headers, 'Subject'),
      date:    getHeader(headers, 'Date'),
      body:    extractBody(data.payload).slice(0, BODY_CHAR_CAP),
      snippet: data.snippet || '',
    };
  }));
});

// Builds an RFC 2822 message and base64url-encodes it, as required by the Gmail API.
const buildRawMessage = ({ to, subject, body }) => {
  const message = [
    `To: ${to}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ].join('\r\n');

  return Buffer.from(message).toString('base64url');
};

const createDraft = (userId, { to, subject, body }) => withGmailRetry(userId, async (gmail) => {
  const { data } = await gmail.users.drafts.create({
    userId:      'me',
    requestBody: { message: { raw: buildRawMessage({ to, subject, body }) } },
  });
  return data;
});

const sendEmail = (userId, { to, subject, body }) => withGmailRetry(userId, async (gmail) => {
  const { data } = await gmail.users.messages.send({
    userId:      'me',
    requestBody: { raw: buildRawMessage({ to, subject, body }) },
  });
  return data;
});

// Builds a multipart/mixed RFC 2822 message: a text/plain body part plus one
// base64 application/pdf part per attachment ({ filename, base64 }).
const buildRawMessageWithAttachments = ({ to, subject, body, attachments = [] }) => {
  const boundary = `boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;

  const lines = [
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ];

  for (const { filename, base64 } of attachments) {
    lines.push(
      `--${boundary}`,
      'Content-Type: application/pdf',
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      base64,
    );
  }

  lines.push(`--${boundary}--`);

  return Buffer.from(lines.join('\r\n')).toString('base64url');
};

const sendEmailWithAttachments = (userId, { to, subject, body, attachments }) =>
  withGmailRetry(userId, async (gmail) => {
    const { data } = await gmail.users.messages.send({
      userId:      'me',
      requestBody: { raw: buildRawMessageWithAttachments({ to, subject, body, attachments }) },
    });
    return data;
  });

module.exports = { listJobEmails, createDraft, sendEmail, sendEmailWithAttachments };

const jwt   = require('jsonwebtoken');
const axios = require('axios');
const { createOAuth2Client, GMAIL_SCOPES } = require('../config/googleOAuth');
const { saveTokens, isConnected, disconnect } = require('../services/gmailTokenService');
const { listJobEmails, createDraft, sendEmail, sendEmailWithAttachments } = require('../services/gmailApiService');
const { getPool, sql } = require('../config/db');
const { createNotification } = require('../services/notificationService');
require('dotenv').config();

const FRONTEND_URL   = process.env.FRONTEND_URL   || 'http://localhost:5173';
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const AI_SERVICE_TIMEOUT_MS = 60000;

// Google's redirect back to /callback is a plain browser navigation with no
// Authorization header, so the logged-in user's identity is carried through the OAuth
// `state` param as a short-lived, signed JWT rather than a raw user_id (which anyone
// could forge to bind an attacker's Gmail account to a victim's user_id).
const signState = (userId) => jwt.sign({ user_id: userId }, process.env.JWT_SECRET, { expiresIn: '10m' });
const verifyState = (state) => jwt.verify(state, process.env.JWT_SECRET).user_id;

// GET /api/email/auth
// Generates the Google OAuth2 consent URL. Returns it as JSON rather than issuing a
// server-side redirect: this route is behind `protect`, and a plain browser navigation
// (window.location.href) can't carry an Authorization header, so the frontend must call
// this via authenticated axios first and then navigate itself to the returned URL.
const startGmailAuth = (req, res, next) => {
  try {
    const oauth2Client = createOAuth2Client();

    const url = oauth2Client.generateAuthUrl({
      access_type: 'offline',  // required to receive a refresh_token
      prompt:      'consent',  // force refresh_token reissue even on reconnect
      scope:       GMAIL_SCOPES,
      state:       signState(req.user.user_id),
    });

    res.json({ url });
  } catch (error) {
    next(error);
  }
};

// GET /api/email/callback
// Handles Google's redirect: exchanges the auth code for tokens and stores them
// against the user identified by the `state` param.
const handleGmailCallback = async (req, res) => {
  const { code, state, error: oauthError } = req.query;

  if (oauthError) {
    return res.redirect(`${FRONTEND_URL}/emails?gmail=denied`);
  }

  if (!code || !state) {
    return res.redirect(`${FRONTEND_URL}/emails?gmail=error`);
  }

  let userId;
  try {
    userId = verifyState(state);
  } catch (error) {
    return res.redirect(`${FRONTEND_URL}/emails?gmail=invalid_state`);
  }

  try {
    const oauth2Client = createOAuth2Client();
    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.access_token) {
      throw new Error('Google did not return an access_token.');
    }

    await saveTokens(userId, tokens);

    return res.redirect(`${FRONTEND_URL}/emails?gmail=connected`);
  } catch (error) {
    console.error('Gmail OAuth token exchange failed:', error.message);
    return res.redirect(`${FRONTEND_URL}/emails?gmail=error`);
  }
};

// GET /api/email/status
// Returns whether the logged-in user currently has a connected Gmail account.
const getGmailStatus = async (req, res, next) => {
  try {
    const connected = await isConnected(req.user.user_id);
    res.json({ connected });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/email/disconnect
// Revokes local Gmail connection (removes stored tokens).
const disconnectGmail = async (req, res, next) => {
  try {
    await disconnect(req.user.user_id);
    res.json({ message: 'Gmail account disconnected.' });
  } catch (error) {
    next(error);
  }
};

// Upserts synced+classified inbound emails into the Emails table, keyed on
// (user_id, gmail_message_id) — re-syncing just refreshes classification/body.
const upsertSyncedEmails = async (userId, emails) => {
  const pool = getPool();
  for (const e of emails) {
    const messageDate = e.date ? new Date(e.date) : null;
    await pool.request()
      .input('user_id',          sql.Int,       userId)
      .input('gmail_message_id', sql.NVarChar,  e.id)
      .input('sender',           sql.NVarChar,  e.sender || null)
      .input('subject',          sql.NVarChar,  e.subject || null)
      .input('body',             sql.NVarChar(sql.MAX), e.body || null)
      .input('snippet',          sql.NVarChar,  e.snippet || null)
      .input('category',         sql.VarChar,   e.category || null)
      .input('company_name',     sql.NVarChar,  e.company_name || null)
      .input('summary',          sql.NVarChar,  e.summary || null)
      .input('message_date',     sql.DateTime,  Number.isNaN(messageDate?.getTime()) ? null : messageDate)
      .query(`
        MERGE Emails AS target
        USING (SELECT @user_id AS user_id, @gmail_message_id AS gmail_message_id) AS src
          ON target.user_id = src.user_id AND target.gmail_message_id = src.gmail_message_id
        WHEN MATCHED THEN
          UPDATE SET sender = @sender, subject = @subject, body = @body, snippet = @snippet,
                     category = @category, company_name = @company_name, summary = @summary,
                     message_date = @message_date, synced_at = GETDATE()
        WHEN NOT MATCHED THEN
          INSERT (user_id, gmail_message_id, direction, sender, subject, body, snippet, category, company_name, summary, message_date)
          VALUES (@user_id, @gmail_message_id, 'INBOUND', @sender, @subject, @body, @snippet, @category, @company_name, @summary, @message_date);
      `);
  }
};

// Records an outbound email (sent/drafted via the AI outreach composer) so it shows
// up under the "Outreach Sent" tab. Best-effort — failures here shouldn't break sending.
const recordOutboundEmail = async (userId, { to, subject, body }) => {
  try {
    const pool = getPool();
    await pool.request()
      .input('user_id',   sql.Int,      userId)
      .input('recipient', sql.NVarChar, to || null)
      .input('subject',   sql.NVarChar, subject || null)
      .input('body',      sql.NVarChar(sql.MAX), body || null)
      .query(`
        INSERT INTO Emails (user_id, direction, recipient, subject, body, message_date)
        VALUES (@user_id, 'OUTBOUND', @recipient, @subject, @body, GETDATE())
      `);
  } catch (error) {
    console.error('Failed to record outbound email:', error.message);
  }
};

// GET /api/email/fetch-job-emails
// Fetches the latest job-related Gmail messages and forwards them to the Python AI
// service for batch categorization, then upserts the results into the Emails table.
// If classification fails, the raw emails are still returned (with classified: false)
// rather than failing the whole request.
const fetchJobEmails = async (req, res, next) => {
  try {
    const emails = await listJobEmails(req.user.user_id);

    if (emails.length === 0) {
      return res.json({ emails: [], classified: true });
    }

    try {
      const { data } = await axios.post(`${AI_SERVICE_URL}/api/ai/classify-emails`, {
        emails: emails.map(({ id, sender, subject, date, snippet, body }) => ({ id, sender, subject, date, snippet, body })),
      }, { timeout: AI_SERVICE_TIMEOUT_MS });

      const byId = new Map((data.results || []).map(r => [r.id, r]));

      const enriched = emails.map(e => ({
        ...e,
        category:     byId.get(e.id)?.category     || null,
        company_name: byId.get(e.id)?.company_name || null,
        summary:      byId.get(e.id)?.summary      || null,
      }));

      await upsertSyncedEmails(req.user.user_id, enriched);

      if (enriched.length > 0) {
        createNotification(req.user.user_id, {
          type:    'email_sync',
          title:   'New email sync alert',
          message: `${enriched.length} new job-related email${enriched.length === 1 ? '' : 's'} synced from your inbox.`,
          link:    '/emails',
        });
      }

      return res.json({ emails: enriched, classified: true });
    } catch (aiError) {
      console.error('Email classification failed:', aiError.response?.data?.detail || aiError.message);
      await upsertSyncedEmails(req.user.user_id, emails);
      return res.json({
        emails,
        classified:            false,
        classification_error: 'AI classification is temporarily unavailable. Showing unclassified emails.',
      });
    }
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    next(error);
  }
};

// GET /api/email/list
// Reads previously-synced emails (and any outbound outreach we've sent) from the
// Emails table, with a best-effort application linkage: matches the classified
// company_name against the user's saved application history (Proposals x Jobs)
// via a case-insensitive substring match.
const listEmailsHandler = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('user_id', sql.Int, req.user.user_id)
      .query(`
        SELECT
          e.email_id, e.gmail_message_id AS id, e.direction, e.sender, e.recipient,
          e.subject, e.body, e.snippet, e.category, e.company_name, e.summary,
          e.message_date AS date, e.synced_at,
          linked.job_id  AS linked_job_id,
          linked.title   AS linked_job_title
        FROM Emails e
        OUTER APPLY (
          SELECT TOP 1 j.job_id, j.title
          FROM Proposals p
          JOIN Jobs j ON j.job_id = p.job_id
          WHERE p.user_id = e.user_id
            AND e.company_name IS NOT NULL
            AND e.company_name <> 'Unknown'
            AND (
              LOWER(j.company) LIKE '%' + LOWER(e.company_name) + '%'
              OR LOWER(e.company_name) LIKE '%' + LOWER(j.company) + '%'
            )
          ORDER BY p.created_at DESC
        ) linked
        WHERE e.user_id = @user_id
        ORDER BY COALESCE(e.message_date, e.synced_at) DESC
      `);

    res.json({ emails: result.recordset });
  } catch (error) {
    next(error);
  }
};

// POST /api/email/create-draft
// Creates an actual Gmail draft in the user's account. Accepts either a direct
// { to, subject, body } payload, or — when subject/body are omitted — enough context
// ({ to, type, job_title, company_name, context_notes, ... }) to generate them via the
// AI service first.
const createEmailDraft = async (req, res, next) => {
  try {
    const { to, type, job_title, company_name, context_notes, user_skills } = req.body;
    let { subject, body } = req.body;

    if (!to) {
      return res.status(400).json({ message: 'to is required.' });
    }

    if (!subject || !body) {
      if (!type) {
        return res.status(400).json({
          message: 'Provide either { to, subject, body } directly, or { to, type, ... } to generate a draft via AI.',
        });
      }

      const { data } = await axios.post(`${AI_SERVICE_URL}/api/ai/generate-email-draft`, {
        type,
        user_id: req.user.user_id,
        job_title,
        company_name,
        recipient_email: to,
        context_notes,
        user_skills,
      }, { timeout: AI_SERVICE_TIMEOUT_MS });

      subject = subject || data.subject;
      body    = body    || data.body;
    }

    const draft = await createDraft(req.user.user_id, { to, subject, body });
    await recordOutboundEmail(req.user.user_id, { to, subject, body });
    res.status(201).json({ message: 'Draft created successfully.', draft_id: draft.id, subject, body });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    if (error.response?.data?.detail) {
      return res.status(error.response.status).json({ message: error.response.data.detail });
    }
    next(error);
  }
};

// POST /api/email/send
// Sends the email directly via the user's Gmail account.
const sendEmailNow = async (req, res, next) => {
  try {
    const { to, subject, body } = req.body;
    if (!to || !subject || !body) {
      return res.status(400).json({ message: 'to, subject and body are required.' });
    }

    const sent = await sendEmail(req.user.user_id, { to, subject, body });
    await recordOutboundEmail(req.user.user_id, { to, subject, body });
    res.json({ message: 'Email sent successfully.', message_id: sent.id });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    next(error);
  }
};

// POST /api/email/generate-draft
// Calls the Python AI service to draft a cold-outreach / follow-up email using the
// user's active resume for context. Returns { subject, body } for the user to review
// before optionally saving via create-draft or sending via send.
const generateEmailDraft = async (req, res, next) => {
  try {
    const { type, job_title, company_name, context_notes, user_skills } = req.body;
    const recipient_email = req.body.recipient_email ?? req.body.recruiter_email;
    if (!type) return res.status(400).json({ message: 'type is required.' });

    const { data } = await axios.post(`${AI_SERVICE_URL}/api/ai/generate-email-draft`, {
      type,
      user_id: req.user.user_id,
      job_title,
      company_name,
      recipient_email,
      context_notes,
      user_skills,
    }, { timeout: AI_SERVICE_TIMEOUT_MS });

    res.json(data);
  } catch (error) {
    if (error.response?.data?.detail) {
      return res.status(error.response.status).json({ message: error.response.data.detail });
    }
    next(error);
  }
};

// POST /api/email/send-application
// Sends a job application email (tailored cover letter body) with the
// client-generated tailored resume / cover letter PDFs attached, via the
// user's connected Gmail account.
const sendApplicationEmail = async (req, res, next) => {
  try {
    const { to, subject, body, attachments } = req.body;

    if (!to || !subject || !body) {
      return res.status(400).json({ message: 'to, subject and body are required.' });
    }
    if (!Array.isArray(attachments) || attachments.length === 0) {
      return res.status(400).json({ message: 'At least one attachment (filename, base64) is required.' });
    }

    const sent = await sendEmailWithAttachments(req.user.user_id, { to, subject, body, attachments });

    createNotification(req.user.user_id, {
      type:    'application_sent',
      title:   'Application sent',
      message: `Your application to ${to} was sent successfully.`,
      link:    '/emails',
    });

    res.json({ message: 'Application sent successfully.', message_id: sent.id });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    next(error);
  }
};

module.exports = {
  startGmailAuth,
  handleGmailCallback,
  getGmailStatus,
  disconnectGmail,
  fetchJobEmails,
  listEmailsHandler,
  createEmailDraft,
  sendEmailNow,
  generateEmailDraft,
  sendApplicationEmail,
};

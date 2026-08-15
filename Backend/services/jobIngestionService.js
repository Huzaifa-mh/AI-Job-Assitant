const axios = require('axios');
const { getPool, sql } = require('../config/db');
const { getActiveResumeId } = require('./resumeService');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const AI_SERVICE_TIMEOUT_MS = 60000;
const MATCH_SCORE_THRESHOLD = Number(process.env.WHATSAPP_MATCH_THRESHOLD) || 70;

// The WhatsApp client (Phase 1) is a single shared session, not per-user, so there's
// no logged-in user to attribute an incoming message to. WHATSAPP_OWNER_USER_ID names
// whose active resume incoming job posts get scored against. Match scoring is skipped
// (not a failure) when it isn't configured or that user has no active resume.
const getTargetUserId = () => {
  const id = Number(process.env.WHATSAPP_OWNER_USER_ID);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const parseWhatsAppMessage = async (raw_text, source_channel, timestamp) => {
  const { data } = await axios.post(
    `${AI_SERVICE_URL}/api/ai/parse-whatsapp-job`,
    { raw_text, sender_info: source_channel, timestamp },
    { timeout: AI_SERVICE_TIMEOUT_MS }
  );
  return data;
};

const scoreAgainstUserResume = async (userId, raw_text, parsed) => {
  const resumeId = await getActiveResumeId(userId);
  if (!resumeId) return null;

  const pool = getPool();
  const result = await pool.request()
    .input('resume_id', sql.Int, resumeId)
    .query('SELECT raw_text FROM Resumes WHERE resume_id = @resume_id');

  const resumeText = result.recordset[0]?.raw_text;
  if (!resumeText) return null;

  const jobDescription = [parsed.title, parsed.summary, (parsed.skills || []).join(', '), raw_text]
    .filter(Boolean)
    .join('\n');

  const { data } = await axios.post(
    `${AI_SERVICE_URL}/api/ai/match-text`,
    { resume_text: resumeText, job_description: jobDescription },
    { timeout: AI_SERVICE_TIMEOUT_MS }
  );

  return typeof data.match_score === 'number' ? data.match_score : null;
};

const saveWhatsAppJob = async ({ source_channel, source_channel_name, raw_text, parsed, matchScore, targetUserId, needsReview }) => {
  const pool = getPool();
  const result = await pool.request()
    .input('source_channel',      sql.NVarChar, source_channel || null)
    .input('source_channel_name', sql.NVarChar, source_channel_name || null)
    .input('raw_text',            sql.NVarChar(sql.MAX), raw_text)
    .input('title',               sql.NVarChar, parsed.title || null)
    .input('company_name',        sql.NVarChar, parsed.company_name || null)
    .input('recruiter_email',     sql.NVarChar, parsed.recruiter_email || null)
    .input('recruiter_phone',     sql.NVarChar, parsed.recruiter_phone || null)
    .input('location',            sql.NVarChar, parsed.location || null)
    .input('skills',              sql.NVarChar(sql.MAX), JSON.stringify(parsed.skills || []))
    .input('summary',             sql.NVarChar(sql.MAX), parsed.summary || null)
    .input('is_job',              sql.Bit, !!parsed.is_job)
    .input('match_score',         sql.Decimal(5, 2), matchScore)
    .input('user_id',             sql.Int, targetUserId)
    .input('needs_review',        sql.Bit, needsReview)
    .query(`
      INSERT INTO WhatsApp_Jobs
        (source_channel, source_channel_name, raw_text, title, company_name, recruiter_email, recruiter_phone,
         location, skills, summary, is_job, match_score, user_id, needs_review)
      OUTPUT INSERTED.id
      VALUES
        (@source_channel, @source_channel_name, @raw_text, @title, @company_name, @recruiter_email, @recruiter_phone,
         @location, @skills, @summary, @is_job, @match_score, @user_id, @needs_review)
    `);

  return result.recordset[0].id;
};

// Entry point called from whatsappService's message listener for every message that
// already passed the keyword/channel-ID filter. Never throws — a bad message must not
// take down the WhatsApp client's event loop, so every failure is caught and logged.
const ingestWhatsAppMessage = async ({ raw_text, source_channel, source_channel_name, timestamp }) => {
  try {
    const parsed = await parseWhatsAppMessage(raw_text, source_channel, timestamp);

    if (!parsed || !parsed.is_job) {
      return null; // spam / general chat — nothing to persist
    }

    const targetUserId = getTargetUserId();
    let matchScore = null;

    if (targetUserId) {
      try {
        matchScore = await scoreAgainstUserResume(targetUserId, raw_text, parsed);
      } catch (matchError) {
        console.error('[jobIngestion] Match scoring failed:', matchError.response?.data?.detail || matchError.message);
      }
    }

    const needsReview = matchScore !== null && matchScore >= MATCH_SCORE_THRESHOLD && !!parsed.recruiter_email;

    const jobId = await saveWhatsAppJob({ source_channel, source_channel_name, raw_text, parsed, matchScore, targetUserId, needsReview });

    if (needsReview) {
      console.log(`[jobIngestion] WhatsApp job #${jobId} flagged for review (match_score=${matchScore}, recruiter_email=${parsed.recruiter_email})`);
    }

    return { jobId, matchScore, needsReview };
  } catch (error) {
    console.error('[jobIngestion] Failed to ingest WhatsApp message:', error.response?.data?.detail || error.message);
    return null;
  }
};

module.exports = { ingestWhatsAppMessage, MATCH_SCORE_THRESHOLD };

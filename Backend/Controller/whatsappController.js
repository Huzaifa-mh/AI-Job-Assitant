const axios = require('axios');
const {
  STATUS,
  initializeWhatsappClient,
  disconnectWhatsappClient,
  getStatus,
  getQrDataUrl,
  getChannels,
} = require('../services/whatsappService');
const { getPool, sql } = require('../config/db');
const { getActiveResumeId } = require('../services/resumeService');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

// GET /api/whatsapp/status
const getConnectionStatus = (req, res, next) => {
  try {
    res.json({ status: getStatus() });
  } catch (error) {
    next(error);
  }
};

// GET /api/whatsapp/qr
// Kicks off client initialization on first call if it hasn't started yet, then
// returns the most recent QR code (as a scannable data URL) if one is pending.
const getQrCode = async (req, res, next) => {
  try {
    if (getStatus() === STATUS.DISCONNECTED) {
      initializeWhatsappClient();
    }

    const qrDataUrl = await getQrDataUrl();
    res.json({ status: getStatus(), qr: qrDataUrl });
  } catch (error) {
    next(error);
  }
};

// POST /api/whatsapp/disconnect
// Destroys the current client (if any), wipes the session directory, and resets to
// DISCONNECTED so the next QR fetch starts a completely fresh connection.
const disconnect = async (req, res, next) => {
  try {
    await disconnectWhatsappClient();
    res.json({ status: getStatus() });
  } catch (error) {
    next(error);
  }
};

// GET /api/whatsapp/channels
const listChannels = async (req, res, next) => {
  try {
    const channels = await getChannels();
    res.json({ channels });
  } catch (error) {
    next(error);
  }
};

// GET /api/whatsapp/jobs
// Lists parsed WhatsApp job posts for the review dashboard, best matches first.
// NULLs (jobs that couldn't be scored) sort after every scored row under DESC.
const listJobs = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request().query(`
      SELECT id, source_channel, source_channel_name, raw_text, title, company_name,
             recruiter_email, recruiter_phone, location, skills, summary, is_job,
             match_score, needs_review, created_at
      FROM WhatsApp_Jobs
      ORDER BY match_score DESC, created_at DESC
    `);

    const jobs = result.recordset.map((row) => ({
      ...row,
      skills: row.skills ? JSON.parse(row.skills) : [],
    }));

    res.json({ jobs });
  } catch (error) {
    next(error);
  }
};

// POST /api/whatsapp/jobs/:id/match
// Scores a single WhatsApp job post against the logged-in user's active resume
// (used when a job was ingested before an active resume existed, or under a
// different WHATSAPP_OWNER_USER_ID) and persists the result.
const matchJob = async (req, res, next) => {
  try {
    const jobId = Number(req.params.id);
    if (!Number.isInteger(jobId)) {
      return res.status(400).json({ message: 'Invalid job id' });
    }

    const resume_id = await getActiveResumeId(req.user.user_id);
    if (!resume_id) {
      return res.status(400).json({ message: 'Please select or upload an active resume.' });
    }

    const pool = getPool();
    const jobResult = await pool.request()
      .input('id', sql.Int, jobId)
      .query('SELECT id, title, summary, skills, raw_text FROM WhatsApp_Jobs WHERE id = @id');
    const job = jobResult.recordset[0];
    if (!job) return res.status(404).json({ message: 'WhatsApp job not found.' });

    const resumeResult = await pool.request()
      .input('resume_id', sql.Int, resume_id)
      .query('SELECT raw_text FROM Resumes WHERE resume_id = @resume_id');
    const resumeText = resumeResult.recordset[0]?.raw_text;
    if (!resumeText) {
      return res.status(400).json({ message: 'Active resume has no parsed text.' });
    }

    const jobDescription = [job.title, job.summary, job.skills, job.raw_text]
      .filter(Boolean)
      .join('\n');

    const { data } = await axios.post(`${AI_SERVICE_URL}/api/ai/match-text`, {
      resume_text: resumeText,
      job_description: jobDescription,
    }, { timeout: 60000 });

    const matchScore = typeof data.match_score === 'number' ? data.match_score : null;

    await pool.request()
      .input('id', sql.Int, jobId)
      .input('match_score', sql.Decimal(5, 2), matchScore)
      .query('UPDATE WhatsApp_Jobs SET match_score = @match_score WHERE id = @id');

    res.json({ id: jobId, match_score: matchScore });
  } catch (error) {
    if (error.response?.data?.detail) {
      return res.status(error.response.status).json({ message: error.response.data.detail });
    }
    next(error);
  }
};

module.exports = { getConnectionStatus, getQrCode, disconnect, listChannels, listJobs, matchJob };

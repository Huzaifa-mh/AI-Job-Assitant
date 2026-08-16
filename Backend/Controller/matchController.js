const axios            = require('axios');
const { getPool, sql } = require('../config/db');
const { getActiveResumeId } = require('../services/resumeService');
const { createNotification } = require('../services/notificationService');

const FASTAPI_URL = 'http://localhost:8000';

// POST /api/match/job
// Match the user's active resume against a single job
const matchSingleJob = async (req, res, next) => {
  try {
    const { job_id } = req.body;
    const user_id = req.user.user_id;

    if (!job_id)
      return res.status(400).json({ message: 'job_id is required' });

    const resume_id = await getActiveResumeId(user_id);
    if (!resume_id)
      return res.status(400).json({ message: 'Please select or upload an active resume.' });

    const response = await axios.post(`${FASTAPI_URL}/match-job`, {
      user_id,
      resume_id,
      job_id,
    });

    res.json(response.data);
  } catch (error) {
    if (error.response?.data?.detail)
      return res.status(error.response.status).json({ message: error.response.data.detail });
    next(error);
  }
};

// POST /api/match/all
// Match the user's active resume against ALL cached jobs
const matchAllJobs = async (req, res, next) => {
  try {
    const user_id = req.user.user_id;

    const resume_id = await getActiveResumeId(user_id);
    if (!resume_id)
      return res.status(400).json({ message: 'Please select or upload an active resume.' });

    const response = await axios.post(`${FASTAPI_URL}/match-all-jobs`, {
      user_id,
      resume_id,
    });

    const matchedCount = response.data?.results?.length ?? response.data?.matched_count ?? null;
    createNotification(user_id, {
      type:    'job_scoring',
      title:   'Job scoring updated',
      message: matchedCount != null
        ? `Your resume was scored against ${matchedCount} job${matchedCount === 1 ? '' : 's'}. New match results are ready.`
        : 'Your resume was rescored against the latest jobs. New match results are ready.',
      link:    '/analytics',
    });

    res.json(response.data);
  } catch (error) {
    if (error.response?.data?.detail)
      return res.status(error.response.status).json({ message: error.response.data.detail });
    next(error);
  }
};

// GET /api/match/results
// Get all stored match results for the logged-in user's ACTIVE resume — scores
// computed against a different (e.g. previously active) resume are not shown,
// since a match_score only means something relative to the resume that produced it.
const getMatchResults = async (req, res, next) => {
  try {
    const pool      = getPool();
    const resume_id = await getActiveResumeId(req.user.user_id);

    if (!resume_id)
      return res.json({ total: 0, results: [] });

    const result = await pool.request()
      .input('user_id',   sql.Int, req.user.user_id)
      .input('resume_id', sql.Int, resume_id)
      .query(`
        SELECT
          jm.match_id,
          jm.match_score,
          jm.missing_skills,
          jm.matched_skills,
          jm.matched_at,
          j.job_id,
          j.title,
          j.company,
          j.location,
          j.job_url,
          LEFT(j.description, 400) AS description_preview
        FROM Job_Matches jm
        JOIN Jobs j ON jm.job_id = j.job_id
        WHERE jm.user_id = @user_id AND jm.resume_id = @resume_id
        ORDER BY jm.match_score DESC
      `);

    res.json({
      total:   result.recordset.length,
      results: result.recordset,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/match/top
// Get all matched jobs (match_score >= 60%) for the logged-in user's ACTIVE resume,
// sorted by match score
const getTopMatches = async (req, res, next) => {
  try {
    const pool      = getPool();
    const resume_id = await getActiveResumeId(req.user.user_id);

    if (!resume_id)
      return res.json([]);

    const result = await pool.request()
      .input('user_id',   sql.Int, req.user.user_id)
      .input('resume_id', sql.Int, resume_id)
      .query(`
        SELECT
          jm.match_score,
          jm.missing_skills,
          jm.matched_skills,
          j.job_id,
          j.title,
          j.company,
          j.location,
          j.job_url,
          j.company_logo,
          j.employment_type,
          j.salary,
          j.description,
          LEFT(j.description, 200) AS description_preview
        FROM Job_Matches jm
        JOIN Jobs j ON jm.job_id = j.job_id
        WHERE jm.user_id = @user_id AND jm.resume_id = @resume_id AND jm.match_score >= 60
        ORDER BY jm.match_score DESC
      `);

    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
};

module.exports = { matchSingleJob, matchAllJobs, getMatchResults, getTopMatches };
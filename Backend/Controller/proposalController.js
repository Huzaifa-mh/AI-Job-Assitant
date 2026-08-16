const axios            = require('axios');
const { getPool, sql } = require('../config/db');
const { getActiveResumeId } = require('../services/resumeService');

const FASTAPI_URL = 'http://localhost:8000';

// proposal_type values: 'cover_letter' | 'proposal' (legacy) | 'tailored_resume' | 'application_kit'
const ALLOWED_STATUSES = ['draft', 'sent', 'interviewing', 'archived'];

// POST /api/proposals/generate
// Calls the FastAPI DeepSeek proposal generator using the user's active resume.
// Not persisted — the user saves explicitly.
const generateProposal = async (req, res, next) => {
  try {
    const { job_id, content_type } = req.body;
    const user_id = req.user.user_id;

    if (!job_id || !content_type)
      return res.status(400).json({ message: 'job_id and content_type are required' });

    const resume_id = await getActiveResumeId(user_id);
    if (!resume_id)
      return res.status(400).json({ message: 'Please select or upload an active resume.' });

    const response = await axios.post(`${FASTAPI_URL}/generate-proposal`, {
      user_id,
      resume_id,
      job_id,
      content_type,
    });

    res.json(response.data);
  } catch (error) {
    if (error.response?.data?.detail)
      return res.status(error.response.status).json({ message: error.response.data.detail });
    next(error);
  }
};

// POST /api/proposals
// Saves a generated/edited item (cover letter, tailored resume, or a sent
// application_kit record) into the lifecycle history. `status` is optional —
// defaults to 'draft' via the DB column default so existing callers that don't
// pass it (the Cover Letter "Save" button) keep working unchanged.
const saveProposal = async (req, res, next) => {
  try {
    const { job_id, proposal_type, proposal_text, status } = req.body;
    const user_id = req.user.user_id;

    if (!job_id || !proposal_type || !proposal_text)
      return res.status(400).json({ message: 'job_id, proposal_type and proposal_text are required' });

    if (status && !ALLOWED_STATUSES.includes(status))
      return res.status(400).json({ message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}` });

    const pool = getPool();
    const request = pool.request()
      .input('user_id',       sql.Int,      user_id)
      .input('job_id',        sql.Int,      job_id)
      .input('proposal_type', sql.VarChar,  proposal_type)
      .input('proposal_text', sql.NVarChar, proposal_text);

    const result = status
      ? await request
          .input('status', sql.VarChar, status)
          .query(`
            INSERT INTO Proposals (user_id, job_id, proposal_type, proposal_text, status)
            OUTPUT INSERTED.proposal_id, INSERTED.status, INSERTED.created_at
            VALUES (@user_id, @job_id, @proposal_type, @proposal_text, @status)
          `)
      : await request
          .query(`
            INSERT INTO Proposals (user_id, job_id, proposal_type, proposal_text)
            OUTPUT INSERTED.proposal_id, INSERTED.status, INSERTED.created_at
            VALUES (@user_id, @job_id, @proposal_type, @proposal_text)
          `);

    res.status(201).json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
};

// GET /api/proposals
// Lists the logged-in user's saved history items (cover letters, tailored
// resumes, and application_kit send records)
const getMyProposals = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('user_id', sql.Int, req.user.user_id)
      .query(`
        SELECT
          p.proposal_id,
          p.proposal_type,
          p.proposal_text,
          p.status,
          p.created_at,
          p.updated_at,
          j.job_id,
          j.title   AS job_title,
          j.company AS company_name
        FROM Proposals p
        JOIN Jobs j ON p.job_id = j.job_id
        WHERE p.user_id = @user_id
        ORDER BY p.created_at DESC
      `);

    res.json(result.recordset);
  } catch (error) {
    next(error);
  }
};

// PATCH /api/proposals/:id/status
// Updates the lifecycle status of a history item (draft / sent / interviewing / archived)
const updateProposalStatus = async (req, res, next) => {
  try {
    const user_id     = req.user.user_id;
    const proposal_id = req.params.id;
    const { status }  = req.body;

    if (!status || !ALLOWED_STATUSES.includes(status))
      return res.status(400).json({ message: `status must be one of: ${ALLOWED_STATUSES.join(', ')}` });

    const pool = getPool();
    const result = await pool.request()
      .input('proposal_id', sql.Int,     proposal_id)
      .input('user_id',     sql.Int,     user_id)
      .input('status',      sql.VarChar, status)
      .query(`
        UPDATE Proposals
        SET status = @status, updated_at = GETDATE()
        OUTPUT INSERTED.proposal_id, INSERTED.status, INSERTED.updated_at
        WHERE proposal_id = @proposal_id AND user_id = @user_id
      `);

    if (result.recordset.length === 0)
      return res.status(404).json({ message: 'History item not found.' });

    res.json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
};

// DELETE /api/proposals/:id
const deleteProposal = async (req, res, next) => {
  try {
    const user_id     = req.user.user_id;
    const proposal_id = req.params.id;

    const pool = getPool();
    const result = await pool.request()
      .input('proposal_id', sql.Int, proposal_id)
      .input('user_id',     sql.Int, user_id)
      .query(`
        DELETE FROM Proposals
        OUTPUT DELETED.proposal_id
        WHERE proposal_id = @proposal_id AND user_id = @user_id
      `);

    if (result.recordset.length === 0)
      return res.status(404).json({ message: 'History item not found.' });

    res.json({ message: 'Deleted successfully.', proposal_id: Number(proposal_id) });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  generateProposal, saveProposal, getMyProposals,
  updateProposalStatus, deleteProposal,
};

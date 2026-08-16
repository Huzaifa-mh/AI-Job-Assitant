const { getPool, sql }          = require('../config/db');
const { fetchLinkedInJobsBulk } = require('../services/linkedinService');
const { extractSkills, canonicalize } = require('../utils/skillKeywords');
const { getActiveResumeId }     = require('../services/resumeService');

// POST /api/jobs/fetch
// Fetches from RapidAPI and caches into SQL Server. query and country each accept
// comma-separated multi-value input (e.g. "developer, .net, ai engineer" / "Pakistan,
// USA, Remote") — fetchLinkedInJobsBulk fans that out into one JSearch query per
// keyword/country pair, merges, dedupes, and strictly re-filters by date/employment
// type before any of it reaches here.
const fetchAndStoreJobs = async (req, res, next) => {
  try {
    const {   query = 'developer jobs in Karachi',
              country = 'Pakistan',
              date_posted = 'week',
              employment_types = 'FULLTIME',
              num_pages = 1 } = req.body;

    // 1. Pull jobs from LinkedIn via RapidAPI
    const jobs = await fetchLinkedInJobsBulk(query, country, date_posted, employment_types, num_pages);

    if (!jobs || jobs.length === 0)
      return res.status(404).json({ message: 'No jobs returned from API' });

    const pool = getPool();
    let inserted = 0;
    let skipped  = 0;

    // 2. Store each job in SQL Server (skip duplicates by URL)
    for (const job of jobs) {
      // Check if this job URL already exists
      const exists = await pool.request()
        .input('job_url', sql.VarChar, job.job_url)
        .query('SELECT job_id FROM Jobs WHERE job_url = @job_url');

      if (exists.recordset.length > 0) {
        skipped++;
        continue;
      }

      await pool.request()
        .input('title',            sql.VarChar,      job.title)
        .input('company',          sql.VarChar,      job.company)
        .input('location',         sql.VarChar,      job.location)
        .input('description',      sql.NVarChar,     job.description)
        .input('job_url',          sql.VarChar,      job.job_url)
        .input('source',           sql.VarChar,      job.source)
        .input('company_logo',     sql.NVarChar,     job.company_logo)
        .input('employment_type',  sql.VarChar,      job.employment_type)
        .input('salary',           sql.NVarChar,     job.salary)
        .query(`
          INSERT INTO Jobs (title, company, location, description, job_url, source, company_logo, employment_type, salary)
          VALUES (@title, @company, @location, @description, @job_url, @source, @company_logo, @employment_type, @salary)
        `);

      inserted++;
    }

    res.status(201).json({
      message:  `Jobs fetched and cached successfully`,
      inserted,
      skipped,
      total_received: jobs.length,
    });
  } catch (error) {
    // If RapidAPI itself fails, give a clear message
    if (error.response?.status === 403)
      return res.status(403).json({ message: 'Invalid RapidAPI key or host' });
    if (error.response?.status === 429)
      return res.status(429).json({ message: 'RapidAPI rate limit reached. Try again later.' });
    next(error);
  }
};

// Jobs accumulate forever once fetched (nothing ever deletes them outside the
// manual "clear old jobs" action), so the default active feed only surfaces what
// was fetched recently — otherwise every "Fetch Jobs" run just piles more rows
// onto an ever-growing, increasingly stale list the user has to page through.
const ACTIVE_FEED_WINDOW_DAYS = 7;

// GET /api/jobs
// Returns cached jobs with optional search/location filters, scoped by default to
// the active feed window (recently fetched jobs only). Pass `scope=all` to bypass
// the window and search/browse the full historical archive instead.
const getAllJobs = async (req, res, next) => {
  try {
    const { search = '', location = '', page = 1, limit = 10, scope = 'active' } = req.query;
    const offset = (page - 1) * limit;
    const pool   = getPool();
    const recencyClause = scope === 'all' ? '' : 'AND fetched_at >= DATEADD(day, -@windowDays, GETDATE())';

    const applyFilters = (request) => {
      request.input('search',   sql.VarChar, `%${search}%`);
      request.input('location', sql.VarChar, `%${location}%`);
      if (scope !== 'all') request.input('windowDays', sql.Int, ACTIVE_FEED_WINDOW_DAYS);
      return request;
    };

    const result = await applyFilters(pool.request())
      .input('limit',  sql.Int, parseInt(limit))
      .input('offset', sql.Int, parseInt(offset))
      .query(`
        SELECT
          job_id, title, company, location,
          LEFT(description, 300) AS description_preview,
          job_url, source, fetched_at,
          employment_type, salary
        FROM Jobs
        WHERE
          (title       LIKE @search   OR
           company     LIKE @search   OR
           description LIKE @search)
          AND location LIKE @location
          ${recencyClause}
        ORDER BY fetched_at DESC
        OFFSET @offset ROWS
        FETCH NEXT @limit ROWS ONLY
      `);

    // Total count for pagination
    const countResult = await applyFilters(pool.request())
      .query(`
        SELECT COUNT(*) AS total FROM Jobs
        WHERE
          (title LIKE @search OR company LIKE @search OR description LIKE @search)
          AND location LIKE @location
          ${recencyClause}
      `);

    const total = countResult.recordset[0].total;

    res.json({
      jobs:        result.recordset,
      total,
      page:        parseInt(page),
      total_pages: Math.ceil(total / limit),
      scope,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/jobs/:jobId
// Returns a single job with full description
const getJobById = async (req, res, next) => {
  try {
    const pool   = getPool();
    const result = await pool.request()
      .input('job_id', sql.Int, req.params.jobId)
      .query('SELECT * FROM Jobs WHERE job_id = @job_id');

    if (result.recordset.length === 0)
      return res.status(404).json({ message: 'Job not found' });

    res.json(result.recordset[0]);
  } catch (error) {
    next(error);
  }
};

// DELETE /api/jobs/clear
// Clears old cached jobs (useful for refreshing data)
const clearOldJobs = async (req, res, next) => {
  try {
    const pool = getPool();
    await pool.request().query(`
      DELETE FROM Jobs
      WHERE fetched_at < DATEADD(day, -3, GETDATE())
    `);
    res.json({ message: 'Jobs older than 3 days cleared' });
  } catch (error) {
    next(error);
  }
};

// GET /api/jobs/skills-trending
// Aggregates real skill demand across every ingested job (RapidAPI-cached Jobs +
// parsed WhatsApp_Jobs) so the Trending Skills view reflects the user's own live
// dataset instead of a static list. Also cross-references the caller's active
// resume so each card can show whether the skill is already covered.
const getSkillTrends = async (req, res, next) => {
  try {
    const pool = getPool();

    const [jobsResult, waResult] = await Promise.all([
      pool.request().query(`
        SELECT TOP 500 job_id, title, company, job_url, description
        FROM Jobs
        ORDER BY fetched_at DESC
      `),
      pool.request().query(`
        SELECT id, title, company_name, source_channel_name, skills
        FROM WhatsApp_Jobs
        WHERE is_job = 1
      `),
    ]);

    const skillMap = new Map(); // key -> { label, count, jobs: [] }

    const bumpSkill = (key, label, jobRef) => {
      if (!skillMap.has(key)) skillMap.set(key, { label, count: 0, jobs: [] });
      const entry = skillMap.get(key);
      entry.count += 1;
      if (entry.jobs.length < 20) entry.jobs.push(jobRef);
    };

    for (const job of jobsResult.recordset) {
      const text = `${job.title || ''}\n${job.description || ''}`;
      for (const key of extractSkills(text)) {
        const { label } = canonicalize(key);
        bumpSkill(key, label, {
          source:  'rapidapi',
          id:      job.job_id,
          title:   job.title,
          company: job.company,
          url:     job.job_url,
        });
      }
    }

    for (const job of waResult.recordset) {
      // WhatsApp jobs already carry an AI-parsed `skills` JSON array from ingestion —
      // reuse it directly instead of re-extracting from raw text.
      let parsedSkills = [];
      try { parsedSkills = job.skills ? JSON.parse(job.skills) : []; } catch { parsedSkills = []; }

      const keys = parsedSkills.length
        ? extractSkills(parsedSkills.join(' '))
        : [];

      for (const key of keys) {
        const { label } = canonicalize(key);
        bumpSkill(key, label, {
          source:  'whatsapp',
          id:      job.id,
          title:   job.title || 'WhatsApp job post',
          company: job.company_name || job.source_channel_name || 'Unknown',
          url:     null,
        });
      }
    }

    const totalJobs = jobsResult.recordset.length + waResult.recordset.length;

    const skills = [...skillMap.entries()]
      .map(([key, { label, count, jobs }]) => ({
        key,
        label,
        count,
        percentage: totalJobs ? Math.round((count / totalJobs) * 100) : 0,
        jobs,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    // Cross-reference the caller's active resume so the frontend can badge each
    // skill as already covered vs. a gap, without a second round trip.
    let resumeSkillKeys = [];
    const resumeId = await getActiveResumeId(req.user.user_id);
    if (resumeId) {
      const resumeResult = await pool.request()
        .input('resume_id', sql.Int, resumeId)
        .query(`SELECT raw_text FROM Resumes WHERE resume_id = @resume_id`);
      resumeSkillKeys = extractSkills(resumeResult.recordset[0]?.raw_text || '');
    }

    res.json({
      total_jobs:    totalJobs,
      skills,
      resume_skills: resumeSkillKeys,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { fetchAndStoreJobs, getAllJobs, getJobById, clearOldJobs, getSkillTrends };
// Job_Matches was keyed only by (user_id, job_id), so switching active resumes
// silently overwrote/reused the same row instead of tracking a score per resume —
// this migration adds resume_id so scores are associated with the specific resume
// that produced them.
// Run with: node scripts/migrate_job_matches_resume_id.js
const sql = require('mssql');
require('dotenv').config();

const config = {
    server: process.env.DB_SERVER,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: {
        trustServerCertificate: true,
        enableArithAbort: true,
        instanceName: 'SQLEXPRESS',
    },
};

const statements = [
  `IF COL_LENGTH('Job_Matches', 'resume_id') IS NULL ALTER TABLE Job_Matches ADD resume_id INT NULL`,
  // A legacy UNIQUE constraint on (user_id, job_id) predates resume-scoped matches and
  // would block inserting a separate score row per resume for the same job — find and
  // drop it dynamically since its auto-generated name varies per database install.
  `DECLARE @legacyConstraint sysname;
   SELECT @legacyConstraint = i.name
   FROM sys.indexes i
   WHERE i.object_id = OBJECT_ID('Job_Matches')
     AND i.is_unique = 1
     AND i.name <> 'UQ_JobMatches_UserResumeJob'
     AND (
       SELECT STRING_AGG(c.name, ',') WITHIN GROUP (ORDER BY ic.key_ordinal)
       FROM sys.index_columns ic
       JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
       WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
     ) = 'user_id,job_id';
   IF @legacyConstraint IS NOT NULL
     EXEC('ALTER TABLE Job_Matches DROP CONSTRAINT ' + @legacyConstraint);`,
  // Best-effort backfill: attribute existing rows to whichever resume is currently
  // active for that user. Rows for users with no active resume stay NULL and are
  // simply ignored by the now resume-scoped queries going forward.
  `UPDATE jm SET jm.resume_id = r.resume_id
   FROM Job_Matches jm
   JOIN Resumes r ON r.user_id = jm.user_id AND r.is_active = 1
   WHERE jm.resume_id IS NULL`,
  // Filtered unique index: one score per (user, resume, job) — a resume switch no
  // longer clobbers another resume's row, and re-matching the same resume updates
  // its own row in place.
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_JobMatches_UserResumeJob' AND object_id = OBJECT_ID('Job_Matches'))
   CREATE UNIQUE INDEX UQ_JobMatches_UserResumeJob ON Job_Matches(user_id, resume_id, job_id) WHERE resume_id IS NOT NULL`,
];

(async () => {
  try {
    const pool = await sql.connect(config);
    for (const statement of statements) {
      await pool.request().query(statement);
      console.log('OK:', statement.split('\n')[0].slice(0, 80));
    }
    console.log('Migration complete.');
    await pool.close();
  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  }
})();

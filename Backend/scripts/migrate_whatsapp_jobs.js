// One-off migration for the WhatsApp Job Automation pipeline (Phase 3).
// Run with: node scripts/migrate_whatsapp_jobs.js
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
  `IF OBJECT_ID('WhatsApp_Jobs', 'U') IS NULL
   CREATE TABLE WhatsApp_Jobs (
     id               INT IDENTITY PRIMARY KEY,
     source_channel   NVARCHAR(255) NULL,
     raw_text         NVARCHAR(MAX) NOT NULL,
     title            NVARCHAR(255) NULL,
     company_name     NVARCHAR(255) NULL,
     recruiter_email  NVARCHAR(255) NULL,
     recruiter_phone  NVARCHAR(50) NULL,
     location         NVARCHAR(255) NULL,
     skills           NVARCHAR(MAX) NULL,
     summary          NVARCHAR(MAX) NULL,
     is_job           BIT NOT NULL DEFAULT 0,
     match_score      DECIMAL(5, 2) NULL,
     user_id          INT NULL FOREIGN KEY REFERENCES Users(user_id),
     needs_review     BIT NOT NULL DEFAULT 0,
     created_at       DATETIME NOT NULL DEFAULT GETDATE()
   )`,
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_WhatsAppJobs_MatchScore_CreatedAt')
   CREATE INDEX IX_WhatsAppJobs_MatchScore_CreatedAt ON WhatsApp_Jobs(match_score DESC, created_at DESC)`,
  // Human-readable chat/channel name (e.g. "Jobs Remote"), captured best-effort at
  // ingestion time — source_channel alone is just the raw WhatsApp JID.
  `IF COL_LENGTH('WhatsApp_Jobs', 'source_channel_name') IS NULL
   ALTER TABLE WhatsApp_Jobs ADD source_channel_name NVARCHAR(255) NULL`,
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

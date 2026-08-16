// One-off migration for the Application Lifecycle Manager upgrade to History.
// Run with: node scripts/migrate_proposal_lifecycle.js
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
  // Tracks when a proposal's status last changed (set via PATCH /api/proposals/:id/status)
  `IF COL_LENGTH('Proposals', 'updated_at') IS NULL
   ALTER TABLE Proposals ADD updated_at DATETIME NOT NULL CONSTRAINT DF_Proposals_updated_at DEFAULT GETDATE()`,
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

// One-off migration for the AI Communication Hub upgrade to the Emails page.
// Run with: node scripts/migrate_emails.js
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
  `IF OBJECT_ID('Emails', 'U') IS NULL
   CREATE TABLE Emails (
     email_id          INT IDENTITY PRIMARY KEY,
     user_id           INT NOT NULL FOREIGN KEY REFERENCES Users(user_id),
     gmail_message_id  NVARCHAR(100) NULL,
     direction         VARCHAR(10) NOT NULL DEFAULT 'INBOUND',
     sender            NVARCHAR(300) NULL,
     recipient         NVARCHAR(300) NULL,
     subject           NVARCHAR(500) NULL,
     body              NVARCHAR(MAX) NULL,
     snippet           NVARCHAR(1000) NULL,
     category          VARCHAR(30) NULL,
     company_name      NVARCHAR(200) NULL,
     summary           NVARCHAR(1000) NULL,
     message_date      DATETIME NULL,
     synced_at         DATETIME NOT NULL DEFAULT GETDATE(),
     CONSTRAINT UQ_Emails_UserGmailMsg UNIQUE (user_id, gmail_message_id)
   )`,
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

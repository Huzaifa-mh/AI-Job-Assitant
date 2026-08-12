// One-off migration for Gmail OAuth2 token storage.
// Run with: node scripts/migrate_gmail_tokens.js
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
  `IF OBJECT_ID('GmailTokens', 'U') IS NULL
   CREATE TABLE GmailTokens (
     user_id       INT NOT NULL PRIMARY KEY FOREIGN KEY REFERENCES Users(user_id),
     access_token  NVARCHAR(MAX) NOT NULL,
     refresh_token NVARCHAR(MAX) NULL,
     scope         NVARCHAR(500) NULL,
     token_expiry  DATETIME NOT NULL,
     connected_at  DATETIME NOT NULL DEFAULT GETDATE(),
     updated_at    DATETIME NOT NULL DEFAULT GETDATE()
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

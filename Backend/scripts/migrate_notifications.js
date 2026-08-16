// One-off migration for the live Notification Bell system.
// Run with: node scripts/migrate_notifications.js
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
  `IF OBJECT_ID('Notifications', 'U') IS NULL
   CREATE TABLE Notifications (
     notification_id INT IDENTITY PRIMARY KEY,
     user_id          INT NOT NULL FOREIGN KEY REFERENCES Users(user_id),
     type             VARCHAR(50) NOT NULL,
     title            NVARCHAR(200) NOT NULL,
     message          NVARCHAR(500) NOT NULL,
     link             NVARCHAR(300) NULL,
     is_read          BIT NOT NULL DEFAULT 0,
     created_at       DATETIME NOT NULL DEFAULT GETDATE()
   )`,
  `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Notifications_User_CreatedAt')
   CREATE INDEX IX_Notifications_User_CreatedAt ON Notifications(user_id, created_at DESC)`,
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

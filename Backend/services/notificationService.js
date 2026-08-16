const { getPool, sql } = require('../config/db');

// Best-effort notification insert — callers fire-and-forget this so a
// notification failure never breaks the feature that triggered it.
const createNotification = async (userId, { type, title, message, link = null }) => {
  try {
    const pool = getPool();
    await pool.request()
      .input('user_id', sql.Int,      userId)
      .input('type',    sql.VarChar,  type)
      .input('title',   sql.NVarChar, title)
      .input('message', sql.NVarChar, message)
      .input('link',    sql.NVarChar, link)
      .query(`
        INSERT INTO Notifications (user_id, type, title, message, link)
        VALUES (@user_id, @type, @title, @message, @link)
      `);
  } catch (error) {
    console.error('Failed to create notification:', error.message);
  }
};

module.exports = { createNotification };

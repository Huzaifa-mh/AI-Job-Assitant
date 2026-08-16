const { getPool, sql } = require('../config/db');

// GET /api/notifications
// Returns the logged-in user's most recent notifications plus an unread count.
const getNotifications = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('user_id', sql.Int, req.user.user_id)
      .query(`
        SELECT TOP 30 notification_id, type, title, message, link, is_read, created_at
        FROM Notifications
        WHERE user_id = @user_id
        ORDER BY created_at DESC
      `);

    const unreadResult = await pool.request()
      .input('user_id', sql.Int, req.user.user_id)
      .query(`SELECT COUNT(*) AS unread_count FROM Notifications WHERE user_id = @user_id AND is_read = 0`);

    res.json({
      notifications: result.recordset,
      unread_count:  unreadResult.recordset[0].unread_count,
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/notifications/:id/read
const markAsRead = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('notification_id', sql.Int, req.params.id)
      .input('user_id',         sql.Int, req.user.user_id)
      .query(`
        UPDATE Notifications
        SET is_read = 1
        OUTPUT INSERTED.notification_id
        WHERE notification_id = @notification_id AND user_id = @user_id
      `);

    if (result.recordset.length === 0)
      return res.status(404).json({ message: 'Notification not found.' });

    res.json({ message: 'Marked as read.', notification_id: Number(req.params.id) });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/notifications/read-all
const markAllAsRead = async (req, res, next) => {
  try {
    const pool = getPool();
    await pool.request()
      .input('user_id', sql.Int, req.user.user_id)
      .query(`UPDATE Notifications SET is_read = 1 WHERE user_id = @user_id AND is_read = 0`);

    res.json({ message: 'All notifications marked as read.' });
  } catch (error) {
    next(error);
  }
};

module.exports = { getNotifications, markAsRead, markAllAsRead };

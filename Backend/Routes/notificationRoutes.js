const express = require('express');
const router = express.Router();
const { protect } = require('../Middleware/authMiddleware');
const { getNotifications, markAsRead, markAllAsRead } = require('../Controller/notificationController');

router.use(protect);

router.get('/', getNotifications);
router.patch('/read-all', markAllAsRead);
router.patch('/:id/read', markAsRead);

module.exports = router;

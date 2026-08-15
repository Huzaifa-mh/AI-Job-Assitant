const express = require('express');
const router = express.Router();
const { protect } = require('../Middleware/authMiddleware');
const {
  getConnectionStatus,
  getQrCode,
  disconnect,
  listChannels,
  listJobs,
  matchJob,
} = require('../Controller/whatsappController');

router.get('/status', protect, getConnectionStatus);
router.get('/qr', protect, getQrCode);
router.post('/disconnect', protect, disconnect);
router.get('/channels', protect, listChannels);
router.get('/jobs', protect, listJobs);
router.post('/jobs/:id/match', protect, matchJob);

module.exports = router;

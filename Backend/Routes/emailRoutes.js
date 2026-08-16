const express = require('express');
const router  = express.Router();
const { protect } = require('../Middleware/authMiddleware');
const {
  startGmailAuth,
  handleGmailCallback,
  getGmailStatus,
  disconnectGmail,
  fetchJobEmails,
  createEmailDraft,
  sendEmailNow,
  generateEmailDraft,
  sendApplicationEmail,
} = require('../Controller/emailController');

router.get('/auth',     protect, startGmailAuth);
router.get('/callback', handleGmailCallback); // Google redirects here directly — no Authorization header, identity comes from the signed `state` param
router.get('/status',   protect, getGmailStatus);
router.delete('/disconnect', protect, disconnectGmail);

router.get('/fetch-job-emails', protect, fetchJobEmails);
router.post('/create-draft',    protect, createEmailDraft);
router.post('/send',            protect, sendEmailNow);
router.post('/generate-draft',  protect, generateEmailDraft);
router.post('/send-application', protect, sendApplicationEmail);

module.exports = router;

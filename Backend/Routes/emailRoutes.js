const express = require('express');
const router  = express.Router();
const { protect } = require('../Middleware/authMiddleware');
const {
  startGmailAuth,
  handleGmailCallback,
  getGmailStatus,
  disconnectGmail,
  fetchJobEmails,
  listEmailsHandler,
  createEmailDraft,
  sendEmailNow,
  generateEmailDraft,
  sendApplicationEmail,
} = require('../Controller/emailController');

router.get('/auth',     protect, startGmailAuth);
router.get('/callback', handleGmailCallback); // Google redirects here directly — no Authorization header, identity comes from the signed `state` param
router.get('/status',   protect, getGmailStatus);
router.delete('/disconnect', protect, disconnectGmail);

router.get('/list',             protect, listEmailsHandler);
router.get('/fetch-job-emails', protect, fetchJobEmails);
router.post('/create-draft',    protect, createEmailDraft);
router.post('/send',            protect, sendEmailNow);
router.post('/send-reply',      protect, sendEmailNow); // same handler — named for the Communication Hub composer's "send directly via Gmail" action
router.post('/generate-draft',  protect, generateEmailDraft);
router.post('/send-application', protect, sendApplicationEmail);

module.exports = router;

const { getValidAccessToken } = require('../services/gmailTokenService');

// Attaches a guaranteed-valid Gmail access token to req.gmailAccessToken, transparently
// refreshing an expired one first. Use on any route that needs to call the Gmail API.
// Must run after `protect` (needs req.user.user_id).
const requireGmailAuth = async (req, res, next) => {
  try {
    const accessToken = await getValidAccessToken(req.user.user_id);

    if (!accessToken) {
      return res.status(428).json({ message: 'Gmail account not connected. Please connect Gmail first.' });
    }

    req.gmailAccessToken = accessToken;
    next();
  } catch (error) {
    return res.status(401).json({ message: 'Gmail authorization expired or invalid. Please reconnect your Gmail account.' });
  }
};

module.exports = { requireGmailAuth };

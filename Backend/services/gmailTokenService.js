const { getPool, sql } = require('../config/db');
const { encrypt, decrypt } = require('./tokenEncryptionService');
const { createOAuth2Client } = require('../config/googleOAuth');

// Refresh a minute early to avoid a request racing against the exact expiry instant.
const EXPIRY_BUFFER_MS = 60 * 1000;

// Persists (upserts) a user's Gmail tokens, encrypting both before storage. Google only
// returns a refresh_token on the FIRST consent (or when prompt=consent forces re-issue),
// so on re-connect we keep the existing refresh_token on file if this exchange didn't
// return a new one.
const saveTokens = async (userId, tokens) => {
  const pool = getPool();
  const accessToken  = encrypt(tokens.access_token);
  const refreshToken = tokens.refresh_token ? encrypt(tokens.refresh_token) : null;
  const expiry        = tokens.expiry_date ? new Date(tokens.expiry_date) : new Date(Date.now() + 3600 * 1000);
  const scope         = tokens.scope || null;

  const existing = await pool.request()
    .input('user_id', sql.Int, userId)
    .query('SELECT user_id FROM GmailTokens WHERE user_id = @user_id');

  if (existing.recordset.length === 0) {
    await pool.request()
      .input('user_id',       sql.Int,     userId)
      .input('access_token',  sql.NVarChar, accessToken)
      .input('refresh_token', sql.NVarChar, refreshToken)
      .input('token_expiry',  sql.DateTime, expiry)
      .input('scope',         sql.VarChar,  scope)
      .query(`
        INSERT INTO GmailTokens (user_id, access_token, refresh_token, token_expiry, scope)
        VALUES (@user_id, @access_token, @refresh_token, @token_expiry, @scope)
      `);
    return;
  }

  const request = pool.request()
    .input('user_id',      sql.Int,      userId)
    .input('access_token', sql.NVarChar, accessToken)
    .input('token_expiry', sql.DateTime, expiry)
    .input('scope',        sql.VarChar,  scope);

  if (refreshToken) {
    request.input('refresh_token', sql.NVarChar, refreshToken);
    await request.query(`
      UPDATE GmailTokens SET
        access_token  = @access_token,
        refresh_token = @refresh_token,
        token_expiry  = @token_expiry,
        scope         = @scope,
        updated_at    = GETDATE()
      WHERE user_id = @user_id
    `);
  } else {
    await request.query(`
      UPDATE GmailTokens SET
        access_token = @access_token,
        token_expiry = @token_expiry,
        scope        = @scope,
        updated_at   = GETDATE()
      WHERE user_id = @user_id
    `);
  }
};

const getStoredTokens = async (userId) => {
  const pool = getPool();
  const result = await pool.request()
    .input('user_id', sql.Int, userId)
    .query('SELECT access_token, refresh_token, token_expiry, scope FROM GmailTokens WHERE user_id = @user_id');

  if (result.recordset.length === 0) return null;

  const row = result.recordset[0];
  return {
    access_token:  decrypt(row.access_token),
    refresh_token: row.refresh_token ? decrypt(row.refresh_token) : null,
    token_expiry:  row.token_expiry,
    scope:         row.scope,
  };
};

// Returns a valid access token for the user, transparently refreshing (and persisting)
// it first if it's expired or about to expire. Returns null if Gmail isn't connected.
const getValidAccessToken = async (userId) => {
  const stored = await getStoredTokens(userId);
  if (!stored) return null;

  const isExpired = new Date(stored.token_expiry).getTime() - EXPIRY_BUFFER_MS <= Date.now();
  if (!isExpired) return stored.access_token;

  if (!stored.refresh_token) {
    throw new Error('Gmail access token expired and no refresh_token is on file — user must reconnect their Gmail account.');
  }

  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials({ refresh_token: stored.refresh_token });

  const { credentials } = await oauth2Client.refreshAccessToken();
  await saveTokens(userId, { ...credentials, refresh_token: credentials.refresh_token || stored.refresh_token });

  return credentials.access_token;
};

// Unconditionally refreshes the access token via the stored refresh_token, regardless
// of what our own expiry bookkeeping says. Used when Gmail itself rejects a token with
// 401 despite our records showing it as still valid (revoked externally, clock skew, ...).
const forceRefreshAccessToken = async (userId) => {
  const stored = await getStoredTokens(userId);
  if (!stored?.refresh_token) {
    throw new Error('No refresh_token on file — user must reconnect their Gmail account.');
  }

  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials({ refresh_token: stored.refresh_token });

  const { credentials } = await oauth2Client.refreshAccessToken();
  await saveTokens(userId, { ...credentials, refresh_token: credentials.refresh_token || stored.refresh_token });

  return credentials.access_token;
};

const isConnected = async (userId) => {
  const stored = await getStoredTokens(userId);
  return !!stored;
};

const disconnect = async (userId) => {
  const pool = getPool();
  await pool.request()
    .input('user_id', sql.Int, userId)
    .query('DELETE FROM GmailTokens WHERE user_id = @user_id');
};

module.exports = { saveTokens, getStoredTokens, getValidAccessToken, forceRefreshAccessToken, isConnected, disconnect };

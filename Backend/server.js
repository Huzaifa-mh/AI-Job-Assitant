// Registered before any other requires so a crash during module loading (e.g. a
// bad optional dependency like whatsapp-web.js/Puppeteer) is logged instead of
// exiting silently with no output — the "[nodemon] clean exit" symptom.
process.on('uncaughtException', (err) => console.error('[UNCAUGHT EXCEPTION]', err));
process.on('unhandledRejection', (reason, promise) => console.error('[UNHANDLED REJECTION]', reason));

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { connectDB } = require('./config/db');
const { errorHandler } = require('./Middleware/errorMiddleware');

const authRoutes = require('./Routes/authRoutes');
const userRoutes = require('./Routes/userRoutes');

dotenv.config();const app =express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

const path = require('path');

const resumeRoutes = require('./Routes/resumeUploadRoutes');
app.use('/api/resume', resumeRoutes);

const jobRoutes = require('./Routes/jobRoutes');
app.use('/api/jobs', jobRoutes);

const matchRoutes = require('./Routes/matchRoutes');
app.use('/api/match', matchRoutes);

const applyRoutes = require('./Routes/applyRoutes');
app.use('/api/apply', applyRoutes);

const proposalRoutes = require('./Routes/proposalRoutes');
app.use('/api/proposals', proposalRoutes);

const athenaRoutes = require('./Routes/athenaRoutes');
app.use('/api/athena', athenaRoutes);

const emailRoutes = require('./Routes/emailRoutes');
app.use('/api/email', emailRoutes);

const whatsappRoutes = require('./Routes/whatsappRoutes');
app.use('/api/whatsapp', whatsappRoutes);

const notificationRoutes = require('./Routes/notificationRoutes');
app.use('/api/notifications', notificationRoutes);

// Must be registered after every route above — Express only routes errors to
// middleware registered later in the stack, so mounting this earlier (as it was
// before) meant errors thrown by routes below it fell through to Express's default
// HTML error page instead of this JSON handler.
app.use(errorHandler);

let server;

connectDB()
  .then(() => {
    server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch((error) => {
    // Without this catch, a DB connection failure left app.listen() uncalled and no other
    // handle open — the event loop drained and node exited with code 0 right after boot,
    // which is what showed up as an unexplained "[nodemon] clean exit" with no error text.
    console.error('[server] Failed to connect to the database:', error.message);
  });

// Defensive keep-alive: an open app.listen() handle already keeps the event loop alive on
// its own, but this guards the failure path above — a rejected connectDB() — from letting
// the process exit silently before the underlying issue is visible/fixed.
setInterval(() => {}, 1 << 30);
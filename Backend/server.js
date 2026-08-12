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

// Must be registered after every route above — Express only routes errors to
// middleware registered later in the stack, so mounting this earlier (as it was
// before) meant errors thrown by routes below it fell through to Express's default
// HTML error page instead of this JSON handler.
app.use(errorHandler);

connectDB().then((() => {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
}));
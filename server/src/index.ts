import express from 'express';
import cors from 'cors';
import projectsRouter from './routes/projects.js';
import repositoriesRouter from './routes/repositories.js';
import cloneRouter from './routes/clone.js';
import uploadRouter from './routes/upload.js';
import analyticsRouter from './routes/analytics.js';
import cacheRouter from './routes/cache.js';
import settingsRouter from './routes/settings.js';
import { errorHandler } from './middleware/errorHandler.js';
import { localOnly } from './middleware/localOnly.js';
import { resumeAnalyzeAllJobs } from './queue/analyzeAll.js';
import { secureExistingUploads } from './git/uploadedRepository.js';

const app = express();
const port = Number(process.env.PORT) || 3001;
const bindAddress = process.env.BIND_ADDRESS || '127.0.0.1';

// Middleware
app.use(localOnly);
app.use(cors()); // localOnly already refused the origins that are not allowed
app.use(express.json());

// Routes
app.use('/projects', projectsRouter);
app.use('/repositories/clone', cloneRouter);
app.use('/repositories', repositoriesRouter);
app.use('/upload', uploadRouter);
app.use('/cache', cacheRouter);
app.use('/settings', settingsRouter);
app.use('/', analyticsRouter);

// Error handling middleware
app.use(errorHandler);

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

secureExistingUploads();

app.listen(port, bindAddress, () => {
  console.log(`Server running at http://localhost:${port}`);
  resumeAnalyzeAllJobs().catch((error) => {
    console.error('Failed to resume the analysis jobs:', error);
  });
});

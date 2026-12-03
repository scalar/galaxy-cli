#!/usr/bin/env node
// File generated from our OpenAPI spec by Scalar. See README.md for details.

import { run } from './index.js';

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(typeof process.exitCode === 'number' ? process.exitCode : 0);
});

void run();

// Simple build script to inject environment variables
const fs = require('fs');
const path = require('path');

// Read config template
const configPath = path.join(__dirname, 'config.js');
let config = fs.readFileSync(configPath, 'utf8');

// Replace placeholder with environment variable
const backendUrl = process.env.BACKEND_URL || 'ws://localhost:8000';
config = config.replace('__BACKEND_URL__', backendUrl);

// Write to output
fs.writeFileSync(configPath, config);

console.log(`✅ Config built with BACKEND_URL: ${backendUrl}`);

const {app, server} = require('./app');
const pool = require('./src/config/db');
const { port } = require('./src/config/config.js');

// process.env.TZ = 'UTC';

// Function to start server with port fallback
const startServer = (port) => {
  const portNum = parseInt(port);
  server.listen(portNum, () => {
    console.log(`Server is running on http://localhost:${portNum}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${portNum} is already in use. Trying next port...`);
      startServer(portNum + 1);
    } else {
      console.error('Server error:', err);
    }
  });
};

// Start server
startServer(port);
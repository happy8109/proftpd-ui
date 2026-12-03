const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'proftpd-ui',
      cwd: path.resolve(__dirname, '..'),
      script: 'server/dist/index.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};

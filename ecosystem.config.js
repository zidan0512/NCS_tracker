module.exports = {
  apps: [{
    name: 'neurophysiology-tracker',
    script: './server-simple.js',
    instances: 1,
    exec_mode: 'fork',
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    env_development: {
      NODE_ENV: 'development',
      PORT: 3000
    },
    // Restart settings
    max_restarts: 10,
    min_uptime: '10s',
    max_memory_restart: '150M',
    
    // Logging
    log_file: './logs/app.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    
    // Auto restart on file changes (for development)
    watch: false,
    ignore_watch: ['node_modules', 'logs', 'backups'],
    
    // Other settings
    autorestart: true,
    restart_delay: 4000,
    
    // Health monitoring
    health_check_grace_period: 10000,
    health_check_fatal_exceptions: true
  }]
};
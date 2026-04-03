/**
 * Qwen Code Telegram Bridge - Main Entry Point
 * 
 * A secure bridge system that allows interaction with Qwen Code
 * capabilities via Telegram.
 */

require('dotenv').config();

const express = require('express');
const path = require('path');

// Import modules
const AuditLogger = require('./audit/logger');
const SessionManager = require('./session/manager');
const AuthManager = require('./security/auth');
const AllowlistManager = require('./security/allowlist');
const InputValidator = require('./security/validator');
const CommandHandler = require('./bot/commands');
const TelegramBotHandler = require('./bot/telegram');

// Load configuration
const defaultConfig = require('../config/default.json');

// Merge with environment overrides
const config = {
  ...defaultConfig,
  security: {
    ...defaultConfig.security,
    sessionTimeout: parseInt(process.env.SESSION_TIMEOUT, 10) || defaultConfig.security.sessionTimeout,
    confirmationTimeout: parseInt(process.env.CONFIRMATION_TIMEOUT, 10) || defaultConfig.security.confirmationTimeout,
    rateLimit: parseInt(process.env.RATE_LIMIT, 10) || defaultConfig.security.rateLimit,
    maxPendingConfirmations: parseInt(process.env.MAX_PENDING_CONFIRMATIONS, 10) || defaultConfig.security.maxPendingConfirmations
  },
  qwen: {
    ...defaultConfig.qwen,
    workDir: process.env.QWEN_WORKDIR || defaultConfig.qwen.workDir,
    maxOutputLength: parseInt(process.env.MAX_OUTPUT_LENGTH, 10) || defaultConfig.qwen.maxOutputLength
  },
  server: {
    port: parseInt(process.env.PORT, 10) || defaultConfig.server.port,
    host: process.env.HOST || defaultConfig.server.host
  }
};

// Initialize components
console.log('🚀 Starting Qwen Code Telegram Bridge...');

// Create audit logger
const auditLogger = new AuditLogger(config.logging);
auditLogger.log('STARTUP', { 
  message: 'Bridge server starting',
  config: {
    port: config.server.port,
    workDir: config.qwen.workDir,
    webhookMode: process.env.WEBHOOK_MODE === 'true'
  }
});

// Create security managers
const authManager = new AuthManager(config, auditLogger);
const allowlistManager = new AllowlistManager(config, auditLogger);
const sessionManager = new SessionManager(config.security, auditLogger);
const validator = new InputValidator(allowlistManager);

// Create Telegram bot FIRST (before command handler)
let telegramBot;
try {
  telegramBot = new TelegramBotHandler(config, null, auditLogger); // Temporary null for commandHandler
} catch (error) {
  console.error('❌ Failed to initialize Telegram bot:', error.message);
  console.log('💡 Make sure TELEGRAM_BOT_TOKEN is set in your environment');
  process.exit(1);
}

// Create command handler (with telegramBot reference)
const commandHandler = new CommandHandler(
  config,
  authManager,
  allowlistManager,
  sessionManager,
  validator,
  auditLogger,
  telegramBot // Pass telegramBot reference for streaming
);

// Re-link command handler to telegram bot
telegramBot.commandHandler = commandHandler;

// Start the bot
telegramBot.start().catch(err => {
  console.error('❌ Failed to start Telegram bot:', err);
  process.exit(1);
});

// Create Express server for webhook mode and health checks
const app = express();
app.use(express.json());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    sessions: sessionManager.getStats().activeSessions,
    pendingConfirmations: sessionManager.getStats().pendingConfirmations
  });
});

// Status endpoint (protected)
app.get('/status', (req, res) => {
  // Simple token-based auth for status endpoint
  const token = req.headers['x-api-token'];
  const expectedToken = process.env.API_TOKEN;
  
  if (expectedToken && token !== expectedToken) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  res.json({
    sessions: sessionManager.getStats(),
    auth: authManager.getStats(),
    allowlist: allowlistManager.getStats(),
    audit: auditLogger.getStats(),
    config: {
      workDir: config.qwen.workDir,
      rateLimit: config.security.rateLimit,
      sessionTimeout: config.security.sessionTimeout
    }
  });
});

// Webhook endpoint for Telegram
app.post('/webhook', (req, res) => {
  if (process.env.WEBHOOK_MODE !== 'true') {
    return res.status(404).send('Webhook not enabled');
  }
  
  // Telegram will send updates here
  // The node-telegram-bot-api handles this when configured for webhooks
  res.status(200).send('OK');
});

// Start server
const server = app.listen(config.server.port, config.server.host, async () => {
  console.log(`✅ Server running on http://${config.server.host}:${config.server.port}`);
  console.log(`📊 Health check: http://${config.server.host}:${config.server.port}/health`);
  
  // Get bot username asynchronously
  let botUsername = 'unknown';
  try {
    const botInfo = await telegramBot.getBotInfo();
    botUsername = botInfo.username || 'unknown';
  } catch (e) {
    // Ignore error, use default
  }
  
  console.log(`🤖 Telegram bot: @${botUsername}`);
  console.log('');
  console.log('📝 Available commands:');
  console.log('   /start - Start the bot');
  console.log('   /help - Show help');
  console.log('   /status - System status');
  console.log('');
  console.log('🔒 Security features enabled:');
  console.log(`   • User authentication: ${authManager.developmentMode ? 'Development mode (all users allowed)' : 'Enabled'}`);
  console.log(`   • Command allowlisting: ${allowlistManager.blockedCommands.length} blocked commands`);
  console.log(`   • Rate limiting: ${config.security.rateLimit} requests/minute`);
  console.log(`   • Session timeout: ${config.security.sessionTimeout / 60000} minutes`);
  console.log(`   • Confirmation timeout: ${config.security.confirmationTimeout / 60000} minutes`);
  console.log('');
  console.log('Press Ctrl+C to stop');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('\n🛑 SIGTERM received. Shutting down gracefully...');
  auditLogger.log('SHUTDOWN', { reason: 'SIGTERM' });
  
  server.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });
  
  // Force close after 10 seconds
  setTimeout(() => {
    console.log('⚠️ Force closing...');
    process.exit(1);
  }, 10000);
});

process.on('SIGINT', () => {
  console.log('\n🛑 SIGINT received. Shutting down gracefully...');
  auditLogger.log('SHUTDOWN', { reason: 'SIGINT' });
  
  server.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });
});

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  auditLogger.logError('uncaught_exception', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  auditLogger.logError('unhandled_rejection', reason instanceof Error ? reason : new Error(String(reason)));
});

// Export for testing
module.exports = { app, config, auditLogger, sessionManager, authManager };

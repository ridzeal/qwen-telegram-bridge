/**
 * Audit Logger - Records all security-relevant events
 */

const fs = require('fs');
const path = require('path');
const winston = require('winston');
const { formatDuration } = require('../utils/helpers');

class AuditLogger {
  constructor(config) {
    this.config = config;
    this.logPath = config.auditLogPath || './logs/audit';
    this.ensureLogDirectory();
    
    // Create Winston logger for audit
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.json()
      ),
      defaultMeta: { service: 'qwen-telegram-bridge' },
      transports: [
        new winston.transports.File({
          filename: path.join(this.logPath, 'audit.log'),
          maxsize: 10 * 1024 * 1024, // 10MB
          maxFiles: 10
        })
      ]
    });
    
    // Also log to console in development
    if (process.env.DEBUG === 'true') {
      this.logger.add(new winston.transports.Console({
        format: winston.format.combine(
          winston.format.colorize(),
          winston.format.simple()
        )
      }));
    }
  }
  
  ensureLogDirectory() {
    if (!fs.existsSync(this.logPath)) {
      fs.mkdirSync(this.logPath, { recursive: true });
    }
  }
  
  /**
   * Log an audit event
   * @param {string} event - Event type
   * @param {object} details - Event details
   */
  log(event, details) {
    const auditEntry = {
      timestamp: new Date().toISOString(),
      event,
      ...details
    };
    
    this.logger.info(event, auditEntry);
  }
  
  /**
   * Log user authentication
   * @param {string|number} userId - Telegram user ID
   * @param {boolean} success - Whether auth succeeded
   * @param {string} reason - Reason for failure (if applicable)
   */
  logAuth(userId, success, reason = null) {
    this.log('AUTH', {
      userId,
      success,
      reason,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log command execution
   * @param {string|number} userId - Telegram user ID
   * @param {string} command - Command type
   * @param {string} input - User input
   * @param {object} result - Execution result
   * @param {number} duration - Execution duration in ms
   */
  logCommand(userId, command, input, result, duration) {
    this.log('COMMAND', {
      userId,
      command,
      input: this.sanitizeInput(input),
      success: result.success,
      error: result.error ? result.error.message : null,
      duration: formatDuration(duration),
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log security violation
   * @param {string|number} userId - Telegram user ID
   * @param {string} violation - Violation type
   * @param {string} details - Violation details
   */
  logSecurityViolation(userId, violation, details) {
    this.log('SECURITY_VIOLATION', {
      userId,
      violation,
      details,
      severity: 'HIGH',
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log rate limit hit
   * @param {string|number} userId - Telegram user ID
   */
  logRateLimit(userId) {
    this.log('RATE_LIMIT', {
      userId,
      action: 'blocked',
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log confirmation request
   * @param {string|number} userId - Telegram user ID
   * @param {string} operation - Operation requiring confirmation
   * @param {boolean} confirmed - Whether user confirmed
   */
  logConfirmation(userId, operation, confirmed) {
    this.log('CONFIRMATION', {
      userId,
      operation,
      confirmed,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log session event
   * @param {string|number} userId - Telegram user ID
   * @param {string} event - Session event type
   * @param {string} sessionId - Session ID
   */
  logSession(userId, event, sessionId) {
    this.log('SESSION', {
      userId,
      event,
      sessionId,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Log error
   * @param {string} context - Error context
   * @param {Error} error - Error object
   * @param {object} meta - Additional metadata
   */
  logError(context, error, meta = {}) {
    this.log('ERROR', {
      context,
      error: error.message,
      stack: error.stack,
      ...meta,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * Sanitize sensitive input for logging
   * @param {string} input - Input to sanitize
   * @returns {string} Sanitized input
   */
  sanitizeInput(input) {
    if (!input) return '';
    
    // Truncate long inputs
    let sanitized = input.length > 500 ? input.substring(0, 500) + '...' : input;
    
    // Mask potential secrets
    sanitized = sanitized
      .replace(/password[=:]\s*\S+/gi, 'password=***')
      .replace(/token[=:]\s*\S+/gi, 'token=***')
      .replace(/secret[=:]\s*\S+/gi, 'secret=***')
      .replace(/api[_-]?key[=:]\s*\S+/gi, 'api_key=***');
    
    return sanitized;
  }
  
  /**
   * Get audit log statistics
   * @returns {object} Statistics
   */
  getStats() {
    const logFile = path.join(this.logPath, 'audit.log');
    
    if (!fs.existsSync(logFile)) {
      return { entries: 0, size: 0 };
    }
    
    const stats = fs.statSync(logFile);
    const content = fs.readFileSync(logFile, 'utf8');
    const entries = content.split('\n').filter(line => line.trim()).length;
    
    return {
      entries,
      size: stats.size,
      lastModified: stats.mtime
    };
  }
}

module.exports = AuditLogger;

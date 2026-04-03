/**
 * Session Manager - Manages user sessions and pending confirmations
 */

const NodeCache = require('node-cache');
const { generateId } = require('../utils/helpers');

class SessionManager {
  constructor(config, auditLogger) {
    this.config = config;
    this.auditLogger = auditLogger;
    
    // Session cache
    this.sessions = new NodeCache({
      stdTTL: config.sessionTimeout / 1000,
      checkperiod: 60,
      useClones: true
    });
    
    // Pending confirmations cache
    this.pendingConfirmations = new NodeCache({
      stdTTL: config.confirmationTimeout / 1000,
      checkperiod: 30,
      useClones: true
    });
    
    // Rate limiting cache
    this.rateLimits = new NodeCache({
      stdTTL: 60, // Reset every minute
      checkperiod: 10,
      useClones: true
    });
    
    // Set up deletion callbacks
    this.sessions.on('del', (key, value) => {
      if (value && value.userId) {
        this.auditLogger?.logSession(value.userId, 'expired', key);
      }
    });
    
    this.pendingConfirmations.on('del', (key, value) => {
      if (value && value.userId && !value.confirmed && !value.cancelled) {
        this.auditLogger?.logConfirmation(value.userId, value.operation, false);
      }
    });
  }
  
  /**
   * Create or update a session for a user
   * @param {string|number} userId - Telegram user ID
   * @param {object} userData - User data to store
   * @returns {string} Session ID
   */
  createSession(userId, userData = {}) {
    const sessionId = generateId();

    const session = {
      id: sessionId,
      userId,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      commandCount: 0,
      conversationHistory: [], // Store conversation for continuity
      consecutiveFailures: 0, // Track consecutive failures
      lastProgressUpdate: Date.now(), // Track last progress update
      ...userData
    };

    this.sessions.set(sessionId, session);
    this.auditLogger?.logSession(userId, 'created', sessionId);

    return sessionId;
  }
  
  /**
   * Get session by ID
   * @param {string} sessionId - Session ID
   * @returns {object|null} Session or null
   */
  getSession(sessionId) {
    return this.sessions.get(sessionId) || null;
  }
  
  /**
   * Get session by user ID (returns most recent)
   * @param {string|number} userId - Telegram user ID
   * @returns {object|null} Session or null
   */
  getSessionByUser(userId) {
    const keys = this.sessions.keys();

    for (const key of keys) {
      const session = this.sessions.get(key);
      if (session && session.userId === userId) {
        return session;
      }
    }

    return null;
  }

  /**
   * Add message to conversation history
   * @param {string} sessionId - Session ID
   * @param {string} role - 'user' or 'assistant'
   * @param {string} content - Message content
   */
  addConversationMessage(sessionId, role, content) {
    const session = this.sessions.get(sessionId);
    if (session) {
      // Limit history to last 10 messages to avoid token limits
      if (session.conversationHistory.length >= 20) {
        session.conversationHistory.shift();
      }
      session.conversationHistory.push({
        role,
        content,
        timestamp: Date.now()
      });
      this.sessions.set(sessionId, session);
    }
  }

  /**
   * Get conversation history as context string
   * @param {string} sessionId - Session ID
   * @returns {string} Formatted conversation history
   */
  getConversationContext(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session || !session.conversationHistory || session.conversationHistory.length === 0) {
      return '';
    }

    // Format as conversation context
    return session.conversationHistory
      .map(msg => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`)
      .join('\n');
  }

  /**
   * Record a failure for the session
   * @param {string} sessionId - Session ID
   * @returns {object} Failure info including whether threshold was reached
   */
  recordFailure(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return { consecutiveFailures: 0, thresholdReached: false };

    session.consecutiveFailures++;
    session.lastActivity = Date.now();
    this.sessions.set(sessionId, session);

    const thresholdReached = session.consecutiveFailures >= 3;
    
    if (thresholdReached) {
      console.warn(`[Session] User ${session.userId} reached failure threshold (${session.consecutiveFailures})`);
    }

    return {
      consecutiveFailures: session.consecutiveFailures,
      thresholdReached
    };
  }

  /**
   * Reset failure count on success
   * @param {string} sessionId - Session ID
   */
  resetFailures(sessionId) {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.consecutiveFailures = 0;
      this.sessions.set(sessionId, session);
    }
  }

  /**
   * Check if progress update should be sent
   * @param {string} sessionId - Session ID
   * @param {number} intervalMs - Minimum interval between updates (default 30s)
   * @returns {boolean} True if progress update should be sent
   */
  shouldSendProgressUpdate(sessionId, intervalMs = 30000) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const now = Date.now();
    const elapsed = now - session.lastProgressUpdate;

    if (elapsed >= intervalMs) {
      session.lastProgressUpdate = now;
      this.sessions.set(sessionId, session);
      return true;
    }

    return false;
  }
  
  /**
   * Update session activity
   * @param {string} sessionId - Session ID
   */
  touchSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActivity = Date.now();
      session.commandCount++;
      this.sessions.set(sessionId, session);
    }
  }
  
  /**
   * Delete a session
   * @param {string} sessionId - Session ID
   */
  deleteSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (session) {
      this.auditLogger?.logSession(session.userId, 'deleted', sessionId);
    }
    this.sessions.del(sessionId);
  }
  
  /**
   * Create a pending confirmation
   * @param {string|number} userId - Telegram user ID
   * @param {string} operation - Operation type
   * @param {object} data - Operation data
   * @returns {string} Confirmation ID
   */
  createConfirmation(userId, operation, data) {
    const confirmationId = generateId();
    
    // Check max pending confirmations
    const pendingCount = this.getPendingConfirmationCount(userId);
    if (pendingCount >= this.config.maxPendingConfirmations) {
      throw new Error('Maximum pending confirmations reached');
    }
    
    const confirmation = {
      id: confirmationId,
      userId,
      operation,
      data,
      createdAt: Date.now(),
      confirmed: false,
      cancelled: false
    };
    
    this.pendingConfirmations.set(confirmationId, confirmation);
    
    return confirmationId;
  }
  
  /**
   * Get pending confirmation
   * @param {string} confirmationId - Confirmation ID
   * @returns {object|null} Confirmation or null
   */
  getConfirmation(confirmationId) {
    return this.pendingConfirmations.get(confirmationId) || null;
  }
  
  /**
   * Confirm a pending operation
   * @param {string} confirmationId - Confirmation ID
   * @returns {object|null} Confirmation data or null
   */
  confirm(confirmationId) {
    const confirmation = this.pendingConfirmations.get(confirmationId);
    if (!confirmation) {
      return null;
    }
    
    confirmation.confirmed = true;
    this.pendingConfirmations.set(confirmationId, confirmation);
    
    this.auditLogger?.logConfirmation(confirmation.userId, confirmation.operation, true);
    
    return confirmation;
  }
  
  /**
   * Cancel a pending operation
   * @param {string} confirmationId - Confirmation ID
   * @returns {object|null} Confirmation data or null
   */
  cancel(confirmationId) {
    const confirmation = this.pendingConfirmations.get(confirmationId);
    if (!confirmation) {
      return null;
    }
    
    confirmation.cancelled = true;
    this.pendingConfirmations.set(confirmationId, confirmation);
    
    this.auditLogger?.logConfirmation(confirmation.userId, confirmation.operation, false);
    
    return confirmation;
  }
  
  /**
   * Delete a confirmation
   * @param {string} confirmationId - Confirmation ID
   */
  deleteConfirmation(confirmationId) {
    this.pendingConfirmations.del(confirmationId);
  }
  
  /**
   * Get count of pending confirmations for a user
   * @param {string|number} userId - Telegram user ID
   * @returns {number} Count
   */
  getPendingConfirmationCount(userId) {
    const keys = this.pendingConfirmations.keys();
    return keys.filter(key => {
      const conf = this.pendingConfirmations.get(key);
      return conf && conf.userId === userId && !conf.confirmed && !conf.cancelled;
    }).length;
  }
  
  /**
   * Check rate limit for a user
   * @param {string|number} userId - Telegram user ID
   * @returns {{allowed: boolean, remaining: number, resetIn: number}}
   */
  checkRateLimit(userId) {
    const key = `rate:${userId}`;
    let count = this.rateLimits.get(key) || 0;
    
    if (count >= this.config.rateLimit) {
      this.auditLogger?.logRateLimit(userId);
      return {
        allowed: false,
        remaining: 0,
        resetIn: 60 // seconds
      };
    }
    
    this.rateLimits.set(key, count + 1);
    
    return {
      allowed: true,
      remaining: this.config.rateLimit - count - 1,
      resetIn: 60
    };
  }
  
  /**
   * Get all active sessions
   * @returns {object[]} Array of sessions
   */
  getAllSessions() {
    const keys = this.sessions.keys();
    return keys.map(key => this.sessions.get(key)).filter(Boolean);
  }
  
  /**
   * Get all pending confirmations
   * @returns {object[]} Array of confirmations
   */
  getAllPendingConfirmations() {
    const keys = this.pendingConfirmations.keys();
    return keys.map(key => this.pendingConfirmations.get(key)).filter(Boolean);
  }
  
  /**
   * Get statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      activeSessions: this.sessions.keys().length,
      pendingConfirmations: this.pendingConfirmations.keys().length,
      sessionKeys: this.sessions.keys(),
      confirmationKeys: this.pendingConfirmations.keys()
    };
  }
  
  /**
   * Clear all data (for testing)
   */
  clear() {
    this.sessions.flush();
    this.pendingConfirmations.flush();
    this.rateLimits.flush();
  }
}

module.exports = SessionManager;

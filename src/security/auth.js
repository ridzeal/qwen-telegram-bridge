/**
 * Authentication Module - Verifies user identity
 */

const { parseCommaSeparated } = require('../utils/helpers');

class AuthManager {
  constructor(config, auditLogger) {
    this.config = config;
    this.auditLogger = auditLogger;
    
    // Parse allowed user IDs from environment
    this.allowedUserIds = new Set(
      parseCommaSeparated(process.env.ALLOWED_USER_IDS || '')
    );
    
    // Parse admin user IDs from environment
    this.adminUserIds = new Set(
      parseCommaSeparated(process.env.ADMIN_USER_IDS || '')
    );
    
    // If no allowed users configured, warn but allow all (development mode)
    this.developmentMode = this.allowedUserIds.size === 0;
    
    if (this.developmentMode) {
      console.warn('⚠️  WARNING: No ALLOWED_USER_IDS configured. Running in development mode.');
    }
  }
  
  /**
   * Authenticate a Telegram user
   * @param {string|number} userId - Telegram user ID
   * @param {object} user - Telegram user object
   * @returns {{authenticated: boolean, isAdmin: boolean, error?: string}}
   */
  authenticate(userId, user = {}) {
    const userIdStr = String(userId);
    
    // Development mode - allow all
    if (this.developmentMode) {
      this.auditLogger?.logAuth(userId, true, 'development_mode');
      return {
        authenticated: true,
        isAdmin: this.adminUserIds.has(userIdStr),
        username: user.username || user.first_name || 'Unknown'
      };
    }
    
    // Check if user is in allowlist
    if (!this.allowedUserIds.has(userIdStr)) {
      this.auditLogger?.logAuth(userId, false, 'not_in_allowlist');
      return {
        authenticated: false,
        isAdmin: false,
        error: 'Unauthorized: Your Telegram account is not authorized to use this bot.'
      };
    }
    
    // Check if user is admin
    const isAdmin = this.adminUserIds.has(userIdStr);
    
    this.auditLogger?.logAuth(userId, true);
    
    return {
      authenticated: true,
      isAdmin,
      username: user.username || user.first_name || 'Unknown'
    };
  }
  
  /**
   * Check if user is admin
   * @param {string|number} userId - Telegram user ID
   * @returns {boolean} True if admin
   */
  isAdmin(userId) {
    return this.adminUserIds.has(String(userId));
  }
  
  /**
   * Check if user is allowed
   * @param {string|number} userId - Telegram user ID
   * @returns {boolean} True if allowed
   */
  isAllowed(userId) {
    if (this.developmentMode) return true;
    return this.allowedUserIds.has(String(userId));
  }
  
  /**
   * Add user to allowlist (admin only)
   * @param {string|number} userId - User ID to add
   * @param {string|number} adminId - Admin performing the action
   * @returns {{success: boolean, error?: string}}
   */
  addUser(userId, adminId) {
    if (!this.isAdmin(adminId)) {
      return { success: false, error: 'Only admins can modify allowlist' };
    }
    
    this.allowedUserIds.add(String(userId));
    this.auditLogger?.log('ALLOWLIST_UPDATE', {
      action: 'add',
      targetUserId: userId,
      adminId,
      timestamp: new Date().toISOString()
    });
    
    return { success: true };
  }
  
  /**
   * Remove user from allowlist (admin only)
   * @param {string|number} userId - User ID to remove
   * @param {string|number} adminId - Admin performing the action
   * @returns {{success: boolean, error?: string}}
   */
  removeUser(userId, adminId) {
    if (!this.isAdmin(adminId)) {
      return { success: false, error: 'Only admins can modify allowlist' };
    }
    
    // Prevent admin from removing themselves
    if (String(userId) === String(adminId)) {
      return { success: false, error: 'Cannot remove yourself from allowlist' };
    }
    
    this.allowedUserIds.delete(String(userId));
    this.auditLogger?.log('ALLOWLIST_UPDATE', {
      action: 'remove',
      targetUserId: userId,
      adminId,
      timestamp: new Date().toISOString()
    });
    
    return { success: true };
  }
  
  /**
   * Get allowlist statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      allowedUsers: this.allowedUserIds.size,
      adminUsers: this.adminUserIds.size,
      developmentMode: this.developmentMode,
      allowedUserIds: Array.from(this.allowedUserIds),
      adminUserIds: Array.from(this.adminUserIds)
    };
  }
}

module.exports = AuthManager;

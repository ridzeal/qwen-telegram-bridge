/**
 * Allowlist Module - Manages command and path allowlists
 */

const { parseCommaSeparated, isCommandBlocked, validatePath } = require('../utils/helpers');

class AllowlistManager {
  constructor(config, auditLogger) {
    this.config = config;
    this.auditLogger = auditLogger;
    
    // Parse allowed paths from environment
    this.allowedPaths = parseCommaSeparated(
      process.env.ALLOWED_PATHS || '/home/riadhi,/tmp,/var/tmp'
    );
    
    // Parse blocked commands from environment
    this.blockedCommands = [
      ...parseCommaSeparated(process.env.BLOCKED_COMMANDS || ''),
      // Default dangerous commands
      'sudo',
      'su ',
      'passwd',
      'visudo',
      'crontab',
      'systemctl',
      'service ',
      'rm -rf /',
      ':(){:|:&};:',  // Fork bomb
      'mkfs',
      'fdisk',
      'dd if=/dev',
      'shutdown',
      'reboot',
      'init 0',
      'init 6',
      'telinit',
      'runlevel'
    ];
    
    // Parse allowed commands from environment
    // If empty, all non-blocked commands are allowed
    this.allowedCommands = parseCommaSeparated(process.env.ALLOWED_COMMANDS || '');
    
    // Dangerous operations that require confirmation
    this.dangerousOperations = new Set([
      'shell_exec',
      'file_write',
      'file_delete',
      'file_edit',
      'git_push',
      'git_reset',
      'git_force_push',
      'agent_launch'
    ]);
    
    // Operations that specifically require confirmation
    this.requireConfirmation = new Set([
      'shell_exec',
      'file_write',
      'file_delete',
      'file_edit'
    ]);
  }
  
  /**
   * Check if a shell command is allowed
   * @param {string} command - Command to check
   * @returns {{allowed: boolean, reason?: string}}
   */
  isCommandAllowed(command) {
    if (!command || typeof command !== 'string') {
      return { allowed: false, reason: 'Empty command' };
    }
    
    const trimmedCommand = command.trim();
    
    // Check against blocked commands
    if (isCommandBlocked(trimmedCommand, this.blockedCommands)) {
      this.auditLogger?.logSecurityViolation('unknown', 'blocked_command', { command: trimmedCommand });
      return { 
        allowed: false, 
        reason: `Command is blocked for security reasons: ${trimmedCommand.substring(0, 50)}` 
      };
    }
    
    // If allowedCommands is empty, all non-blocked commands are allowed
    if (this.allowedCommands.length === 0) {
      return { allowed: true };
    }
    
    // Check against allowed commands
    const baseCommand = trimmedCommand.split(/\s+/)[0].toLowerCase();
    
    if (this.allowedCommands.some(allowed => {
      const allowedBase = allowed.split(/\s+/)[0].toLowerCase();
      return baseCommand === allowedBase || trimmedCommand.startsWith(allowed + ' ');
    })) {
      return { allowed: true };
    }
    
    return { 
      allowed: false, 
      reason: `Command not in allowlist. Allowed: ${this.allowedCommands.join(', ')}` 
    };
  }
  
  /**
   * Validate a file path
   * @param {string} filePath - Path to validate
   * @returns {{valid: boolean, sanitized?: string, error?: string}}
   */
  validatePath(filePath) {
    return validatePath(filePath, this.allowedPaths);
  }
  
  /**
   * Check if an operation requires confirmation
   * @param {string} operation - Operation type
   * @returns {boolean} True if confirmation required
   */
  requiresConfirmation(operation) {
    return this.requireConfirmation.has(operation);
  }
  
  /**
   * Check if an operation is dangerous
   * @param {string} operation - Operation type
   * @returns {boolean} True if dangerous
   */
  isDangerousOperation(operation) {
    return this.dangerousOperations.has(operation);
  }
  
  /**
   * Get operation risk level
   * @param {string} operation - Operation type
   * @returns {'low' | 'medium' | 'high'} Risk level
   */
  getRiskLevel(operation) {
    if (operation === 'shell_exec') {
      return 'high';
    }
    if (['file_write', 'file_delete', 'file_edit'].includes(operation)) {
      return 'medium';
    }
    if (['file_read', 'dir_list', 'grep', 'glob', 'git_status', 'git_log'].includes(operation)) {
      return 'low';
    }
    return 'medium';
  }
  
  /**
   * Add command to blocked list (admin only)
   * @param {string} command - Command to block
   * @param {string|number} adminId - Admin ID
   * @returns {{success: boolean, error?: string}}
   */
  blockCommand(command, adminId) {
    if (!this.auditLogger) {
      this.blockedCommands.push(command);
      return { success: true };
    }
    
    // In production, only admins should be able to modify
    this.blockedCommands.push(command);
    this.auditLogger.log('ALLOWLIST_UPDATE', {
      action: 'block_command',
      command,
      adminId,
      timestamp: new Date().toISOString()
    });
    
    return { success: true };
  }
  
  /**
   * Add path to allowed list
   * @param {string} pathToAdd - Path to add
   * @param {string|number} adminId - Admin ID
   * @returns {{success: boolean, error?: string}}
   */
  addAllowedPath(pathToAdd, adminId) {
    // Validate the path first
    const validation = validatePath(pathToAdd, ['/']);  // Allow any for this check
    
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }
    
    if (!this.allowedPaths.includes(validation.sanitized)) {
      this.allowedPaths.push(validation.sanitized);
      this.auditLogger?.log('ALLOWLIST_UPDATE', {
        action: 'add_path',
        path: validation.sanitized,
        adminId,
        timestamp: new Date().toISOString()
      });
    }
    
    return { success: true };
  }
  
  /**
   * Get allowlist statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      allowedPaths: this.allowedPaths,
      blockedCommandsCount: this.blockedCommands.length,
      allowedCommandsCount: this.allowedCommands.length,
      allowedCommands: this.allowedCommands.length > 0 ? this.allowedCommands : 'all (non-blocked)',
      dangerousOperations: Array.from(this.dangerousOperations),
      requireConfirmation: Array.from(this.requireConfirmation)
    };
  }
}

module.exports = AllowlistManager;

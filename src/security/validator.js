/**
 * Input Validator - Validates and sanitizes user input
 */

const { validatePath, escapeMarkdown } = require('../utils/helpers');

class InputValidator {
  constructor(allowlistManager) {
    this.allowlistManager = allowlistManager;
  }
  
  /**
   * Validate and sanitize a file path
   * @param {string} filePath - Path to validate
   * @returns {{valid: boolean, sanitized?: string, error?: string}}
   */
  validateFilePath(filePath) {
    if (!filePath || typeof filePath !== 'string') {
      return { valid: false, error: 'Invalid path: path must be a non-empty string' };
    }
    
    // Trim whitespace
    const trimmed = filePath.trim();
    
    if (trimmed.length === 0) {
      return { valid: false, error: 'Invalid path: path cannot be empty' };
    }
    
    // Check for null bytes
    if (trimmed.includes('\0')) {
      return { valid: false, error: 'Invalid path: null bytes not allowed' };
    }
    
    // Check path length
    if (trimmed.length > 1024) {
      return { valid: false, error: 'Invalid path: path too long (max 1024 characters)' };
    }
    
    // Validate against allowlist
    return this.allowlistManager.validatePath(trimmed);
  }
  
  /**
   * Validate a shell command
   * @param {string} command - Command to validate
   * @returns {{valid: boolean, sanitized?: string, error?: string}}
   */
  validateCommand(command) {
    if (!command || typeof command !== 'string') {
      return { valid: false, error: 'Invalid command: command must be a non-empty string' };
    }
    
    const trimmed = command.trim();
    
    if (trimmed.length === 0) {
      return { valid: false, error: 'Invalid command: command cannot be empty' };
    }
    
    // Check for command length
    if (trimmed.length > 4096) {
      return { valid: false, error: 'Invalid command: command too long (max 4096 characters)' };
    }
    
    // Check against allowlist
    const allowlistResult = this.allowlistManager.isCommandAllowed(trimmed);
    
    if (!allowlistResult.allowed) {
      return { valid: false, error: allowlistResult.reason };
    }
    
    return { valid: true, sanitized: trimmed };
  }
  
  /**
   * Validate search pattern for grep/glob
   * @param {string} pattern - Pattern to validate
   * @param {string} type - Pattern type ('grep' or 'glob')
   * @returns {{valid: boolean, sanitized?: string, error?: string}}
   */
  validatePattern(pattern, type = 'grep') {
    if (!pattern || typeof pattern !== 'string') {
      return { valid: false, error: `Invalid ${type} pattern: pattern must be a non-empty string` };
    }
    
    const trimmed = pattern.trim();
    
    if (trimmed.length === 0) {
      return { valid: false, error: `Invalid ${type} pattern: pattern cannot be empty` };
    }
    
    // Check for pattern length
    if (trimmed.length > 512) {
      return { valid: false, error: `Invalid ${type} pattern: pattern too long (max 512 characters)` };
    }
    
    // For grep patterns, check for potentially dangerous regex
    if (type === 'grep') {
      // Check for extremely complex regex that could cause ReDoS
      if (trimmed.includes('.*.*.*') || trimmed.includes('(.*)*')) {
        return { valid: false, error: 'Invalid grep pattern: potentially dangerous regex' };
      }
    }
    
    return { valid: true, sanitized: trimmed };
  }
  
  /**
   * Validate Git operation
   * @param {string} operation - Git operation
   * @param {object} params - Operation parameters
   * @returns {{valid: boolean, error?: string}}
   */
  validateGitOperation(operation, params = {}) {
    const validOperations = [
      'status', 'log', 'diff', 'branch', 'checkout', 
      'add', 'commit', 'push', 'pull', 'fetch', 'merge',
      'rebase', 'reset', 'stash', 'show'
    ];
    
    if (!validOperations.includes(operation)) {
      return { valid: false, error: `Invalid git operation: ${operation}` };
    }
    
    // Dangerous operations require additional checks
    if (operation === 'reset') {
      if (params.mode === 'hard' && params.target) {
        return { 
          valid: true, 
          warning: 'Git reset --hard will discard uncommitted changes' 
        };
      }
    }
    
    if (operation === 'push') {
      if (params.force) {
        return { 
          valid: true, 
          warning: 'Force push can overwrite remote history' 
        };
      }
    }
    
    return { valid: true };
  }
  
  /**
   * Validate file content for write operations
   * @param {string} content - Content to write
   * @returns {{valid: boolean, error?: string}}
   */
  validateFileContent(content) {
    if (content === undefined || content === null) {
      return { valid: false, error: 'Content cannot be null or undefined' };
    }
    
    const contentStr = String(content);
    
    if (contentStr.length > 1024 * 1024) { // 1MB limit
      return { valid: false, error: 'Content too large (max 1MB)' };
    }
    
    return { valid: true };
  }
  
  /**
   * Validate confirmation response
   * @param {string} response - User response
   * @returns {{valid: boolean, confirmed: boolean}}
   */
  validateConfirmation(response) {
    if (!response || typeof response !== 'string') {
      return { valid: false, confirmed: false };
    }
    
    const trimmed = response.trim().toLowerCase();
    
    const confirmWords = ['yes', 'y', 'confirm', 'ok', 'approve', 'sure', 'do it'];
    const cancelWords = ['no', 'n', 'cancel', 'abort', 'stop', 'nevermind'];
    
    if (confirmWords.includes(trimmed)) {
      return { valid: true, confirmed: true };
    }
    
    if (cancelWords.includes(trimmed)) {
      return { valid: true, confirmed: false };
    }
    
    return { valid: false, confirmed: false };
  }
  
  /**
   * Sanitize output for Telegram
   * @param {string} output - Output to sanitize
   * @param {number} maxLength - Maximum length
   * @returns {string} Sanitized output
   */
  sanitizeOutput(output, maxLength = 4000) {
    if (!output) return '';
    
    let sanitized = String(output);
    
    // Truncate if too long
    if (sanitized.length > maxLength) {
      sanitized = sanitized.substring(0, maxLength - 3) + '...';
    }
    
    // Escape markdown for Telegram
    sanitized = escapeMarkdown(sanitized);
    
    return sanitized;
  }
  
  /**
   * Extract command and arguments from message
   * @param {string} message - User message
   * @returns {{command: string, args: string[]}}
   */
  parseCommand(message) {
    if (!message || typeof message !== 'string') {
      return { command: '', args: [] };
    }
    
    const trimmed = message.trim();
    const parts = trimmed.split(/\s+/);
    
    return {
      command: parts[0] || '',
      args: parts.slice(1)
    };
  }
}

module.exports = InputValidator;

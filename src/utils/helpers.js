/**
 * Utility helper functions
 */

const path = require('path');
const sanitize = require('sanitize-filename');

/**
 * Truncate text to maximum length with ellipsis
 * @param {string} text - Text to truncate
 * @param {number} maxLength - Maximum length
 * @returns {string} Truncated text
 */
function truncate(text, maxLength = 4000) {
  if (!text || text.length <= maxLength) {
    return text;
  }
  return text.substring(0, maxLength - 3) + '...';
}

/**
 * Format bytes to human-readable string
 * @param {number} bytes - Size in bytes
 * @returns {string} Formatted size
 */
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * Format milliseconds to human-readable duration
 * @param {number} ms - Duration in milliseconds
 * @returns {string} Formatted duration
 */
function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  
  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
}

/**
 * Escape markdown special characters for Telegram
 * @param {string} text - Text to escape
 * @returns {string} Escaped text
 */
function escapeMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/_/g, '\\_')
    .replace(/\*/g, '\\*')
    .replace(/\[/g, '\\[')
    .replace(/`/g, '\\`');
}

/**
 * Format code block for Telegram
 * @param {string} code - Code to format
 * @param {string} language - Language hint
 * @returns {string} Formatted code block
 */
function formatCodeBlock(code, language = '') {
  if (!code) return '';
  const truncated = truncate(code, 3500);
  return '```' + language + '\n' + truncated + '\n```';
}

/**
 * Validate and sanitize file path
 * @param {string} filePath - Path to validate
 * @param {string[]} allowedBasePaths - List of allowed base paths
 * @returns {{valid: boolean, sanitized: string, error?: string}}
 */
function validatePath(filePath, allowedBasePaths) {
  if (!filePath) {
    return { valid: false, sanitized: '', error: 'Empty path' };
  }
  
  // Sanitize filename components
  const parts = filePath.split(path.sep);
  const sanitizedParts = parts.map(part => sanitize(part));
  const sanitized = path.join(...sanitizedParts);
  const resolved = path.resolve(sanitized);
  
  // Check if path is within allowed base paths
  const isAllowed = allowedBasePaths.some(basePath => {
    const resolvedBase = path.resolve(basePath);
    return resolved === resolvedBase || resolved.startsWith(resolvedBase + path.sep);
  });
  
  if (!isAllowed) {
    return { 
      valid: false, 
      sanitized: '', 
      error: `Path outside allowed directories. Allowed: ${allowedBasePaths.join(', ')}` 
    };
  }
  
  // Check for path traversal attempts
  if (filePath.includes('..')) {
    return { valid: false, sanitized: '', error: 'Path traversal not allowed' };
  }
  
  return { valid: true, sanitized: resolved };
}

/**
 * Parse comma-separated string to array
 * @param {string} str - Comma-separated string
 * @returns {string[]} Array of trimmed values
 */
function parseCommaSeparated(str) {
  if (!str) return [];
  return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

/**
 * Parse integer from environment variable with default
 * @param {string} envVar - Environment variable value
 * @param {number} defaultValue - Default value
 * @returns {number} Parsed integer
 */
function parseIntEnv(envVar, defaultValue) {
  const parsed = parseInt(envVar, 10);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * Parse boolean from environment variable
 * @param {string} envVar - Environment variable value
 * @param {boolean} defaultValue - Default value
 * @returns {boolean} Parsed boolean
 */
function parseBoolEnv(envVar, defaultValue) {
  if (envVar === undefined || envVar === null) return defaultValue;
  return envVar.toLowerCase() === 'true' || envVar === '1';
}

/**
 * Generate a unique ID
 * @returns {string} Unique ID
 */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

/**
 * Check if string matches glob pattern
 * @param {string} str - String to check
 * @param {string} pattern - Glob pattern
 * @returns {boolean} True if matches
 */
function matchesGlob(str, pattern) {
  const regexPattern = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  const regex = new RegExp(`^${regexPattern}$`);
  return regex.test(str);
}

/**
 * Check if command matches blocked pattern
 * @param {string} command - Command to check
 * @param {string[]} blockedPatterns - List of blocked patterns
 * @returns {boolean} True if command is blocked
 */
function isCommandBlocked(command, blockedPatterns) {
  const normalizedCommand = command.toLowerCase().trim();
  
  for (const pattern of blockedPatterns) {
    const normalizedPattern = pattern.toLowerCase().trim();
    
    // Exact match
    if (normalizedCommand === normalizedPattern) {
      return true;
    }
    
    // Starts with (for commands with arguments)
    if (normalizedPattern.endsWith(' ') && normalizedCommand.startsWith(normalizedPattern)) {
      return true;
    }
    
    // Glob pattern match
    if (pattern.includes('*') && matchesGlob(normalizedCommand, normalizedPattern)) {
      return true;
    }
    
    // Contains check for dangerous patterns
    if (!pattern.includes(' ') && normalizedCommand.includes(normalizedPattern)) {
      return true;
    }
  }
  
  return false;
}

/**
 * Format file info for display
 * @param {object} stats - File stats object
 * @returns {string} Formatted file info
 */
function formatFileInfo(stats) {
  const type = stats.isDirectory() ? '📁 Directory' : '📄 File';
  const size = stats.isDirectory() ? '-' : formatBytes(stats.size);
  const modified = new Date(stats.mtime).toLocaleString();
  
  return `${type} | Size: ${size} | Modified: ${modified}`;
}

module.exports = {
  truncate,
  formatBytes,
  formatDuration,
  escapeMarkdown,
  formatCodeBlock,
  validatePath,
  parseCommaSeparated,
  parseIntEnv,
  parseBoolEnv,
  generateId,
  matchesGlob,
  isCommandBlocked,
  formatFileInfo
};

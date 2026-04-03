/**
 * Qwen Code Executor - Executes Qwen Code operations using the actual Qwen CLI
 */

const { exec, spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;
const { promisify } = require('util');
const { formatDuration, formatCodeBlock, truncate } = require('../utils/helpers');
const { spawn: spawnAsync } = require('child_process');

const execAsync = promisify(exec);

// Find qwen CLI path
const QWEN_CLI_PATH = process.env.QWEN_CLI_PATH || '/home/linuxbrew/.linuxbrew/bin/qwen';

class QwenExecutor {
  constructor(config, auditLogger) {
    this.config = config;
    this.auditLogger = auditLogger;
    this.workDir = config.workDir || process.cwd();
    this.timeout = config.timeout || 300000; // 5 minutes for AI operations
    this.maxOutputLength = config.maxOutputLength || 4000;
    this.cliPath = config.cliPath || QWEN_CLI_PATH;
    this.model = config.model || '';
  }

  /**
   * Execute a prompt using the actual Qwen Code CLI
   * @param {string} prompt - The prompt to send to Qwen Code
   * @param {object} options - Execution options
   * @returns {Promise<{success: boolean, output: string, error?: string, duration: number}>}
   */
  async executeQwen(prompt, options = {}) {
    const startTime = Date.now();

    return new Promise((resolve) => {
      const args = [];

      // Add model if specified
      const modelToUse = options.model || this.model;
      if (modelToUse) {
        args.push('-m', modelToUse);
      }

      // Add approval mode (yolo for auto-approve all actions)
      args.push('--approval-mode', 'yolo');

      // Add working directory context
      args.push('-d', this.workDir);

      // Add the prompt as positional argument
      args.push('--');

      // Spawn qwen process
      const child = spawn(this.cliPath, args, {
        cwd: this.workDir,
        env: { ...process.env, ...options.env },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let stdout = '';
      let stderr = '';
      let hasData = false;

      // Write prompt to stdin
      child.stdin.write(prompt);
      child.stdin.end();

      child.stdout.on('data', (data) => {
        hasData = true;
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        const duration = Date.now() - startTime;
        let output = stderr ? `${stdout}\n${stderr}`.trim() : stdout.trim();

        // Filter out debug messages from Qwen CLI output
        const lines = output.split('\n');
        const filteredLines = lines.filter(line => {
          // Skip debug/logging lines from Qwen CLI
          if (line.startsWith('Debug mode enabled')) return false;
          if (line.startsWith('Logging to:')) return false;
          return true;
        });
        output = filteredLines.join('\n');

        console.log(`[Qwen] Completed in ${duration}ms, exit code: ${code}, output length: ${output.length}`);

        resolve({
          success: code === 0 || hasData,
          output: truncate(output, this.maxOutputLength),
          duration,
          prompt,
          exitCode: code
        });
      });

      child.on('error', (error) => {
        const duration = Date.now() - startTime;
        console.error('[Qwen] Process error:', error.message);
        resolve({
          success: false,
          error: error.message,
          duration,
          prompt,
          exitCode: 1
        });
      });

      // Timeout handling
      setTimeout(() => {
        child.kill('SIGTERM');
        const duration = Date.now() - startTime;
        console.error('[Qwen] Timed out after', duration, 'ms');
        resolve({
          success: false,
          error: 'Qwen Code execution timed out',
          duration,
          prompt,
          exitCode: -1
        });
      }, this.timeout);
    });
  }

  /**
   * Execute a prompt using the actual Qwen Code CLI with streaming output
   * @param {string} prompt - The prompt to send to Qwen Code
   * @param {object} options - Execution options including onChunk callback
   * @returns {Promise<{success: boolean, output: string, error?: string, duration: number}>}
   */
  async executeQwenStreaming(prompt, options = {}) {
    const startTime = Date.now();
    const { onChunk } = options;

    return new Promise((resolve) => {
      const args = [];

      // Add model if specified
      const modelToUse = options.model || this.model;
      if (modelToUse) {
        args.push('-m', modelToUse);
      }

      // Add approval mode (yolo for auto-approve all actions)
      args.push('--approval-mode', 'yolo');

      // Add working directory context
      args.push('-d', this.workDir);

      // Add the prompt as positional argument
      args.push('--');

      // Spawn qwen process
      const child = spawn(this.cliPath, args, {
        cwd: this.workDir,
        env: { ...process.env, ...options.env },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let stdout = '';
      let stderr = '';
      let lastSentLength = 0;
      let hasData = false;
      let chunkBuffer = '';

      // Write prompt to stdin
      child.stdin.write(prompt);
      child.stdin.end();

      child.stdout.on('data', (data) => {
        hasData = true;
        const chunk = data.toString();
        stdout += chunk;
        chunkBuffer += chunk;

        // Send chunk to callback if provided - smarter chunking
        if (onChunk) {
          // Find complete lines in buffer for cleaner streaming
          const lastNewlineIndex = chunkBuffer.lastIndexOf('\n');
          
          if (lastNewlineIndex > 100) { // Only send if we have meaningful content
            const completeLines = chunkBuffer.substring(0, lastNewlineIndex);
            const newContent = completeLines.substring(lastSentLength);
            
            if (newContent.length > 30) { // Minimum chunk size
              onChunk(completeLines).catch(err => console.error('[Qwen] onChunk error:', err));
              lastSentLength = completeLines.length;
              chunkBuffer = chunkBuffer.substring(lastNewlineIndex + 1);
            }
          } else if (chunkBuffer.length > 500) {
            // Force send if buffer gets too large (no newlines)
            const newContent = chunkBuffer.substring(lastSentLength);
            if (newContent.length > 50) {
              onChunk(chunkBuffer).catch(err => console.error('[Qwen] onChunk error:', err));
              lastSentLength = chunkBuffer.length;
            }
          }
        }
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        const duration = Date.now() - startTime;
        let output = stderr ? `${stdout}\n${stderr}`.trim() : stdout.trim();

        // Filter out debug messages from Qwen CLI output
        const lines = output.split('\n');
        const filteredLines = lines.filter(line => {
          if (line.startsWith('Debug mode enabled')) return false;
          if (line.startsWith('Logging to:')) return false;
          return true;
        });
        output = filteredLines.join('\n');

        console.log(`[Qwen] Completed in ${duration}ms, exit code: ${code}, output length: ${output.length}`);

        resolve({
          success: code === 0 || hasData,
          output: truncate(output, this.maxOutputLength),
          duration,
          prompt,
          exitCode: code
        });
      });

      child.on('error', (error) => {
        const duration = Date.now() - startTime;
        console.error('[Qwen] Process error:', error.message);
        resolve({
          success: false,
          error: error.message,
          duration,
          prompt,
          exitCode: 1
        });
      });

      // Timeout handling
      setTimeout(() => {
        child.kill('SIGTERM');
        const duration = Date.now() - startTime;
        console.error('[Qwen] Timed out after', duration, 'ms');
        resolve({
          success: false,
          error: 'Qwen Code execution timed out',
          duration,
          prompt,
          exitCode: -1
        });
      }, this.timeout);
    });
  }
  
  /**
   * Execute a shell command
   * @param {string} command - Command to execute
   * @param {object} options - Execution options
   * @returns {Promise<{success: boolean, output: string, error?: string, duration: number}>}
   */
  async executeShell(command, options = {}) {
    const startTime = Date.now();
    
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd: options.cwd || this.workDir,
        timeout: this.timeout,
        maxBuffer: 10 * 1024 * 1024, // 10MB
        env: { ...process.env, ...options.env }
      });
      
      const duration = Date.now() - startTime;
      const output = stderr ? `${stdout}\n${stderr}`.trim() : stdout.trim();
      
      return {
        success: true,
        output: truncate(output, this.maxOutputLength),
        duration,
        command,
        exitCode: 0
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        output: truncate(error.stdout || '', this.maxOutputLength),
        error: error.message,
        stderr: truncate(error.stderr || '', this.maxOutputLength),
        duration,
        command,
        exitCode: error.code || 1
      };
    }
  }
  
  /**
   * Read a file
   * @param {string} filePath - Path to file
   * @returns {Promise<{success: boolean, content?: string, error?: string, duration: number}>}
   */
  async readFile(filePath) {
    const startTime = Date.now();
    
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        content: truncate(content, this.maxOutputLength),
        duration,
        path: filePath,
        size: content.length
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: filePath
      };
    }
  }
  
  /**
   * Write to a file
   * @param {string} filePath - Path to file
   * @param {string} content - Content to write
   * @returns {Promise<{success: boolean, error?: string, duration: number}>}
   */
  async writeFile(filePath, content) {
    const startTime = Date.now();
    
    try {
      // Ensure directory exists
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });
      
      await fs.writeFile(filePath, content, 'utf8');
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        duration,
        path: filePath,
        size: content.length
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: filePath
      };
    }
  }
  
  /**
   * Edit a file (replace content)
   * @param {string} filePath - Path to file
   * @param {object} edit - Edit operation
   * @returns {Promise<{success: boolean, error?: string, duration: number}>}
   */
  async editFile(filePath, edit) {
    const startTime = Date.now();
    
    try {
      const content = await fs.readFile(filePath, 'utf8');
      
      let newContent;
      
      if (edit.type === 'replace') {
        // Replace all occurrences
        newContent = content.replace(
          new RegExp(edit.search, 'g'),
          edit.replace
        );
      } else if (edit.type === 'insert') {
        // Insert at line
        const lines = content.split('\n');
        lines.splice(edit.line - 1, 0, edit.content);
        newContent = lines.join('\n');
      } else if (edit.type === 'delete') {
        // Delete lines
        const lines = content.split('\n');
        lines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1);
        newContent = lines.join('\n');
      } else {
        throw new Error(`Unknown edit type: ${edit.type}`);
      }
      
      await fs.writeFile(filePath, newContent, 'utf8');
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        duration,
        path: filePath,
        editType: edit.type
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: filePath
      };
    }
  }
  
  /**
   * Delete a file
   * @param {string} filePath - Path to file
   * @returns {Promise<{success: boolean, error?: string, duration: number}>}
   */
  async deleteFile(filePath) {
    const startTime = Date.now();
    
    try {
      await fs.unlink(filePath);
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        duration,
        path: filePath
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: filePath
      };
    }
  }
  
  /**
   * List directory contents
   * @param {string} dirPath - Directory path
   * @param {object} options - List options
   * @returns {Promise<{success: boolean, entries?: object[], error?: string, duration: number}>}
   */
  async listDirectory(dirPath, options = {}) {
    const startTime = Date.now();
    
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const duration = Date.now() - startTime;
      
      const formatted = entries.map(entry => ({
        name: entry.name,
        type: entry.isDirectory() ? 'directory' : 'file',
        path: path.join(dirPath, entry.name)
      }));
      
      // Sort: directories first, then files
      formatted.sort((a, b) => {
        if (a.type === b.type) {
          return a.name.localeCompare(b.name);
        }
        return a.type === 'directory' ? -1 : 1;
      });
      
      return {
        success: true,
        entries: formatted,
        duration,
        path: dirPath,
        count: formatted.length
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: dirPath
      };
    }
  }
  
  /**
   * Search with grep
   * @param {string} pattern - Search pattern
   * @param {string} dirPath - Directory to search
   * @param {object} options - Search options
   * @returns {Promise<{success: boolean, matches?: object[], error?: string, duration: number}>}
   */
  async grep(pattern, dirPath, options = {}) {
    const startTime = Date.now();
    
    try {
      const args = [
        '-r',  // Recursive
        '-n',  // Line numbers
        '-I',  // Skip binary files
        '--color=never'
      ];
      
      if (options.ignoreCase) {
        args.push('-i');
      }
      
      if (options.filePattern) {
        args.push('--include', options.filePattern);
      }
      
      args.push(pattern, dirPath);
      
      const { stdout, stderr } = await execAsync(`grep ${args.join(' ')}`, {
        timeout: this.timeout,
        maxBuffer: 10 * 1024 * 1024
      });
      
      const duration = Date.now() - startTime;
      
      // Parse grep output
      const lines = stdout.trim().split('\n').filter(l => l);
      const matches = lines.map(line => {
        const [filePath, ...rest] = line.split(':');
        const [lineNum, ...contentParts] = rest;
        return {
          file: filePath,
          line: parseInt(lineNum, 10),
          content: contentParts.join(':')
        };
      });
      
      return {
        success: true,
        matches: matches.slice(0, 100), // Limit results
        duration,
        pattern,
        path: dirPath,
        totalMatches: matches.length
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      // grep returns exit code 1 if no matches found - that's OK
      if (error.code === 1 && error.stdout) {
        return {
          success: true,
          matches: [],
          duration,
          pattern,
          path: dirPath,
          totalMatches: 0
        };
      }
      
      return {
        success: false,
        error: error.message,
        duration,
        pattern,
        path: dirPath
      };
    }
  }
  
  /**
   * Search with glob pattern
   * @param {string} pattern - Glob pattern
   * @param {string} dirPath - Directory to search
   * @returns {Promise<{success: boolean, files?: string[], error?: string, duration: number}>}
   */
  async glob(pattern, dirPath) {
    const startTime = Date.now();
    
    try {
      const { stdout } = await execAsync(`find "${dirPath}" -name "${pattern}" -type f`, {
        timeout: this.timeout,
        maxBuffer: 10 * 1024 * 1024
      });
      
      const duration = Date.now() - startTime;
      const files = stdout.trim().split('\n').filter(f => f);
      
      return {
        success: true,
        files: files.slice(0, 100), // Limit results
        duration,
        pattern,
        path: dirPath,
        totalFiles: files.length
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        pattern,
        path: dirPath
      };
    }
  }
  
  /**
   * Execute Git operation
   * @param {string} operation - Git operation
   * @param {object} params - Operation parameters
   * @returns {Promise<{success: boolean, output?: string, error?: string, duration: number}>}
   */
  async git(operation, params = {}) {
    const startTime = Date.now();
    
    try {
      let command = 'git';
      
      switch (operation) {
        case 'status':
          command += ' status';
          break;
        case 'log':
          command += ` log --oneline -${params.limit || 10}`;
          break;
        case 'diff':
          command += ' diff' + (params.cached ? ' --cached' : '');
          break;
        case 'branch':
          command += ' branch' + (params.remote ? ' -a' : '');
          break;
        case 'checkout':
          command += ` checkout ${params.branch || params.commit}`;
          break;
        case 'add':
          command += ` add ${params.files || '.'}`;
          break;
        case 'commit':
          command += ` commit -m "${params.message || 'Commit'}"`;
          break;
        case 'push':
          command += ' push' + (params.force ? ' --force' : '');
          if (params.remote) command += ` ${params.remote}`;
          if (params.branch) command += ` ${params.branch}`;
          break;
        case 'pull':
          command += ' pull';
          break;
        case 'fetch':
          command += ' fetch' + (params.all ? ' --all' : '');
          break;
        case 'merge':
          command += ` merge ${params.branch}`;
          break;
        case 'reset':
          command += ` reset --${params.mode || 'mixed'}`;
          if (params.target) command += ` ${params.target}`;
          break;
        case 'stash':
          command += ' stash' + (params.pop ? ' pop' : params.save ? ` save "${params.message}"` : '');
          break;
        default:
          throw new Error(`Unknown git operation: ${operation}`);
      }
      
      const { stdout, stderr } = await execAsync(command, {
        cwd: this.workDir,
        timeout: this.timeout,
        maxBuffer: 10 * 1024 * 1024
      });
      
      const duration = Date.now() - startTime;
      const output = stderr ? `${stdout}\n${stderr}`.trim() : stdout.trim();
      
      return {
        success: true,
        output: truncate(output, this.maxOutputLength),
        duration,
        operation
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        stderr: truncate(error.stderr || '', this.maxOutputLength),
        duration,
        operation
      };
    }
  }
  
  /**
   * Launch an agent for specialized tasks
   * @param {string} agentType - Type of agent
   * @param {string} task - Task description
   * @returns {Promise<{success: boolean, result?: string, error?: string, duration: number}>}
   */
  async launchAgent(agentType, task) {
    const startTime = Date.now();
    
    // This is a placeholder for agent launching
    // In a real implementation, this would integrate with Qwen Code's agent system
    
    try {
      // Simulate agent execution
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        result: `Agent "${agentType}" would process task: ${task.substring(0, 100)}...`,
        duration,
        agentType,
        note: 'Agent execution is a placeholder - integrate with actual Qwen Code agent system'
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        agentType
      };
    }
  }
  
  /**
   * Get file info
   * @param {string} filePath - Path to file
   * @returns {Promise<{success: boolean, info?: object, error?: string, duration: number}>}
   */
  async getFileInfo(filePath) {
    const startTime = Date.now();
    
    try {
      const stats = await fs.stat(filePath);
      const duration = Date.now() - startTime;
      
      return {
        success: true,
        info: {
          path: filePath,
          type: stats.isDirectory() ? 'directory' : 'file',
          size: stats.size,
          created: stats.birthtime,
          modified: stats.mtime,
          accessed: stats.atime,
          permissions: stats.mode.toString(8).slice(-3)
        },
        duration
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      
      return {
        success: false,
        error: error.message,
        duration,
        path: filePath
      };
    }
  }
}

module.exports = QwenExecutor;

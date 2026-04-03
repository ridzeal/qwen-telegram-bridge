/**
 * Command Handler - Processes and routes user commands
 */

const QwenExecutor = require('../executor/qwen');
const { formatDuration, formatCodeBlock, escapeMarkdown } = require('../utils/helpers');

class CommandHandler {
  constructor(config, authManager, allowlistManager, sessionManager, validator, auditLogger, telegramBot) {
    this.config = config;
    this.authManager = authManager;
    this.allowlistManager = allowlistManager;
    this.sessionManager = sessionManager;
    this.validator = validator;
    this.auditLogger = auditLogger;
    this.telegramBot = telegramBot; // Reference to Telegram bot for direct sending
    this.executor = new QwenExecutor(config.qwen, auditLogger);
    
    // Command definitions
    this.commands = {
      'start': { handler: this.handleStart.bind(this), description: 'Start the bot' },
      'help': { handler: this.handleHelp.bind(this), description: 'Show help' },
      'read': { handler: this.handleRead.bind(this), description: 'Read a file', risk: 'low' },
      'write': { handler: this.handleWrite.bind(this), description: 'Write to a file', risk: 'medium' },
      'edit': { handler: this.handleEdit.bind(this), description: 'Edit a file', risk: 'medium' },
      'delete': { handler: this.handleDelete.bind(this), description: 'Delete a file', risk: 'medium' },
      'ls': { handler: this.handleList.bind(this), description: 'List directory', risk: 'low' },
      'grep': { handler: this.handleGrep.bind(this), description: 'Search in files', risk: 'low' },
      'glob': { handler: this.handleGlob.bind(this), description: 'Find files', risk: 'low' },
      'shell': { handler: this.handleShell.bind(this), description: 'Execute shell command', risk: 'high' },
      'git': { handler: this.handleGit.bind(this), description: 'Git operations', risk: 'medium' },
      'agent': { handler: this.handleAgent.bind(this), description: 'Launch agent', risk: 'medium' },
      'status': { handler: this.handleStatus.bind(this), description: 'System status', risk: 'low' },
      'info': { handler: this.handleInfo.bind(this), description: 'File info', risk: 'low' }
    };
  }

  /**
   * Handle incoming command or message
   * @param {object} message - Message object
   * @returns {Promise<object>} Response object
   */
  async handleCommand(message) {
    const startTime = Date.now();

    // Check rate limit
    const rateLimit = this.sessionManager.checkRateLimit(message.userId);
    if (!rateLimit.allowed) {
      return {
        type: 'text',
        text: `⚠️ Rate limit exceeded. Please wait ${rateLimit.resetIn} seconds.`,
        options: { parseMode: 'Markdown' }
      };
    }

    // Authenticate user
    const auth = this.authManager.authenticate(message.userId, {
      username: message.username,
      first_name: message.firstName
    });

    if (!auth.authenticated) {
      return {
        type: 'text',
        text: `🔒 ${auth.error}`,
        options: { parseMode: 'Markdown' }
      };
    }

    // Get or create session
    let session = this.sessionManager.getSessionByUser(message.userId);
    if (!session) {
      const sessionId = this.sessionManager.createSession(message.userId, {
        username: auth.username
      });
      session = this.sessionManager.getSession(sessionId);
    }
    this.sessionManager.touchSession(session.id);

    // Route based on message type
    if (message.type === 'confirmation') {
      return this.handleConfirmation(message);
    }

    if (message.type === 'pagination') {
      return this.handlePagination(message);
    }

    // Check if it's a command (starts with /)
    const isCommand = message.text && message.text.startsWith('/');
    
    if (isCommand) {
      // Parse command
      const { command, args } = this.validator.parseCommand(message.text);
      const normalizedCommand = command.replace('/', '').toLowerCase();

      // Check if command exists
      const cmdDef = this.commands[normalizedCommand];
      if (!cmdDef) {
        return {
          type: 'text',
          text: `❓ Unknown command: ${command}\n\nUse /help to see available commands.`,
          options: { parseMode: 'Markdown' }
        };
      }

      // Execute command
      try {
        const response = await cmdDef.handler(args, message, session);

        // Log command execution
        const duration = Date.now() - startTime;
        this.auditLogger?.logCommand(
          message.userId,
          normalizedCommand,
          message.text,
          { success: true },
          duration
        );

        return response;
      } catch (error) {
        this.auditLogger?.logError('command_execution', error, {
          command: normalizedCommand,
          userId: message.userId
        });

        return {
          type: 'text',
          text: `❌ Error: ${escapeMarkdown(error.message)}`,
          options: { parseMode: 'Markdown' }
        };
      }
    } else {
      // Not a command - proxy to Qwen Code AI
      return this.handleAsk([message.text], message, session);
    }
  }
  
  /**
   * Handle confirmation response
   * @param {object} message - Message object
   * @returns {Promise<object>} Response
   */
  async handleConfirmation(message) {
    const confirmation = this.sessionManager.getConfirmation(message.confirmationId);
    
    if (!confirmation) {
      return {
        type: 'text',
        text: '⏱️ This confirmation has expired or was already processed.',
        options: { parseMode: 'Markdown' }
      };
    }
    
    if (confirmation.userId !== message.userId) {
      return {
        type: 'text',
        text: '🔒 You cannot confirm this operation.',
        options: { parseMode: 'Markdown' }
      };
    }
    
    if (message.confirmed) {
      // Execute the pending operation
      const result = await this.executePendingOperation(confirmation);
      
      this.sessionManager.deleteConfirmation(message.confirmationId);
      
      return {
        type: result.success ? 'code' : 'text',
        text: result.success ? result.output : `❌ ${result.error}`,
        options: { 
          parseMode: 'Markdown',
          language: result.success ? '' : undefined
        }
      };
    } else {
      this.sessionManager.deleteConfirmation(message.confirmationId);
      
      return {
        type: 'text',
        text: '❌ Operation cancelled.',
        options: { parseMode: 'Markdown' }
      };
    }
  }
  
  /**
   * Execute pending confirmed operation
   * @param {object} confirmation - Confirmation object
   * @returns {Promise<object>} Result
   */
  async executePendingOperation(confirmation) {
    const { operation, data } = confirmation;
    
    switch (operation) {
      case 'shell_exec':
        return this.executor.executeShell(data.command, data.options);
        
      case 'file_write':
        return this.executor.writeFile(data.filePath, data.content);
        
      case 'file_delete':
        return this.executor.deleteFile(data.filePath);
        
      case 'file_edit':
        return this.executor.editFile(data.filePath, data.edit);
        
      default:
        return { success: false, error: 'Unknown operation' };
    }
  }
  
  /**
   * Handle pagination
   * @param {object} message - Message object
   * @returns {Promise<object>} Response
   */
  async handlePagination(message) {
    // Placeholder for pagination handling
    return {
      type: 'text',
      text: '📄 Pagination not yet implemented for this view.',
      options: { parseMode: 'Markdown' }
    };
  }
  
  /**
   * Request confirmation for dangerous operation
   * @param {string} userId - User ID
   * @param {string} operation - Operation type
   * @param {object} data - Operation data
   * @param {string} description - Human-readable description
   * @returns {object} Confirmation response
   */
  requestConfirmation(userId, operation, data, description) {
    const confirmationId = this.sessionManager.createConfirmation(userId, operation, data);

    return {
      type: 'confirmation',
      text: `⚠️ *Confirm Operation*\n\n${escapeMarkdown(description)}\n\nThis action requires confirmation.`,
      options: {
        confirmationId,
        parseMode: 'Markdown'
      }
    };
  }

  /**
   * Send response directly to a chat (for streaming updates)
   * @param {number} chatId - Telegram chat ID
   * @param {object} response - Response object
   * @returns {Promise<void>}
   */
  async sendResponseDirect(chatId, response) {
    if (!this.telegramBot || !response) return;
    
    try {
      await this.telegramBot.sendResponseDirect(chatId, response);
    } catch (error) {
      console.error('[CommandHandler] Error sending direct response:', error.message);
    }
  }

  /**
   * Detect frustration in user message
   * @param {string} message - User message
   * @returns {boolean} True if frustration detected
   */
  detectFrustration(message) {
    const frustrationPatterns = [
      /\b(wtf|wt[fh]|what the [fh]uck)\b/i,
      /\b(bullshit|bs|crap|damn it)\b/i,
      /\b(stupid|dumb|useless|broken)\b/i,
      /\b(frustrat[ei]ng|frustrat[ei]d)\b/i,
      /\b(not working|doesn'?t work|isn'?t working)\b/i,
      /\b(why isn'?t|why is this)\b/i,
      /\b(hate this|fucking this)\b/i,
      /^!+$/, // Multiple exclamation marks
      /\?{3,}/, // Multiple question marks
    ];

    return frustrationPatterns.some(pattern => pattern.test(message));
  }

  // ==================== Command Handlers ====================

  async handleAsk(args, message, session) {
    const prompt = args.join(' ');

    if (!prompt || prompt.length < 1) {
      return {
        type: 'text',
        text: `❓ Please provide a message for Qwen Code.`,
        options: { parseMode: 'Markdown' }
      };
    }

    // Ensure session exists
    if (!session) {
      const sessionId = this.sessionManager.createSession(message.userId, {
        username: message.username
      });
      session = this.sessionManager.getSession(sessionId);
    }

    // Check for frustration in user message
    const frustrationDetected = this.detectFrustration(prompt);
    if (frustrationDetected) {
      console.log(`[Frustration] Detected frustration from user ${message.userId}`);
    }

    // Get conversation context for continuity
    const conversationContext = this.sessionManager.getConversationContext(session.id);

    // Build enhanced prompt with context
    let enhancedPrompt = prompt;
    if (conversationContext) {
      enhancedPrompt = `Previous conversation context:\n${conversationContext}\n\nCurrent request: ${prompt}`;
    }

    // Add user message to history
    this.sessionManager.addConversationMessage(session.id, 'user', prompt);

    // Send initial "thinking" message
    await this.sendResponseDirect(message.chatId, {
      type: 'text',
      text: '🤖 _Qwen Code is working..._',
      options: { parseMode: 'Markdown' }
    });

    // Track streamed content to avoid duplicates
    let lastStreamedLength = 0;
    let fullOutput = '';

    // Start progress indicator timer
    const progressInterval = setInterval(() => {
      if (this.sessionManager.shouldSendProgressUpdate(session.id)) {
        this.sendResponseDirect(message.chatId, {
          type: 'text',
          text: '⏳ _Still working on it..._',
          options: { parseMode: 'Markdown' }
        });
      }
    }, 30000); // Check every 30 seconds

    // Execute using Qwen Code CLI with AI (YOLO mode) - streaming
    try {
      const result = await this.executor.executeQwenStreaming(enhancedPrompt, {
        autoApprove: true,
        model: this.config.qwen.model,
        onChunk: async (chunk) => {
          // Only send NEW content since last stream
          const newContent = chunk.substring(lastStreamedLength);
          if (newContent && newContent.length > 0) {
            lastStreamedLength = chunk.length;
            fullOutput = chunk;
            
            await this.sendResponseDirect(message.chatId, {
              type: 'text',
              text: newContent.substring(0, 4000),
              options: { parseMode: 'Markdown' }
            });
          }
        }
      });

      // Clear progress interval
      clearInterval(progressInterval);

      if (result.success) {
        // Reset failure count on success
        this.sessionManager.resetFailures(session.id);
        
        // Add assistant response to history
        this.sessionManager.addConversationMessage(session.id, 'assistant', result.output);

        // Only send final message if there's significant content not yet streamed
        const remainingContent = result.output.substring(fullOutput.length).trim();
        
        if (remainingContent.length > 100) {
          // There's remaining content - send it
          return {
            type: 'text',
            text: remainingContent,
            options: { parseMode: 'Markdown' }
          };
        } else if (fullOutput.length === 0) {
          // Nothing was streamed at all - send full response
          return {
            type: 'text',
            text: result.output || '✅ Done!',
            options: { parseMode: 'Markdown' }
          };
        } else {
          // Most/all content was already streamed - send completion marker only
          return {
            type: 'text',
            text: '_✅ Complete._',
            options: { parseMode: 'Markdown' }
          };
        }
      }

      // Record failure
      const failureInfo = this.sessionManager.recordFailure(session.id);
      
      // If threshold reached, add helpful message
      const errorMessage = result.error || result.stderr || 'Unknown error';
      let responseText = `❌ Qwen Code error:\n${errorMessage}`;
      
      if (failureInfo.thresholdReached) {
        responseText += '\n\n⚠️ _Multiple failures detected. Try:_\n• Rephrasing your request\n• Breaking it into smaller tasks\n• Using a specific command like /ls or /read';
      }

      return {
        type: 'text',
        text: responseText,
        options: { parseMode: 'Markdown' }
      };
    } catch (error) {
      // Clear progress interval
      clearInterval(progressInterval);
      
      // Record failure
      const failureInfo = this.sessionManager.recordFailure(session.id);
      
      let responseText = `❌ Error: ${error.message}`;
      
      if (failureInfo.thresholdReached) {
        responseText += '\n\n⚠️ _Multiple failures detected. Please try again or contact support._';
      }

      return {
        type: 'text',
        text: responseText,
        options: { parseMode: 'Markdown' }
      };
    }
  }

  async handleStart(args, message) {
    return {
      type: 'text',
      text: `👋 Welcome to Qwen Code Telegram Bridge!

I'm connected to Qwen Code AI. Just send me any message and I'll help you with coding tasks!

*How to use:*
• Send any message - I'll process it with Qwen Code AI
• Use commands like /ls, /read, /grep for direct operations

*Examples:*
• "Create a hello world function in JavaScript"
• "Review the code in src/ for issues"
• "How do I fix this error?"

Use /help to see all available commands.

Stay productive! 🚀`,
      options: { parseMode: 'Markdown' }
    };
  }

  async handleHelp(args, message) {
    const commandList = Object.entries(this.commands)
      .map(([name, cmd]) => `• /${name} - ${cmd.description} ${cmd.risk === 'high' ? '⚠️' : ''}`)
      .join('\n');

    return {
      type: 'text',
      text: `📚 *Available Commands*\n\n${commandList}\n\n💡 *Tip:* You can also send regular messages - they'll be processed by Qwen Code AI!`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleRead(args, message) {
    const filePath = args.join(' ');
    
    if (!filePath) {
      return {
        type: 'text',
        text: '❓ Usage: /read <file_path>\n\nExample: /read /home/riadhi/package.json',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const validation = this.validator.validateFilePath(filePath);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const result = await this.executor.readFile(validation.sanitized);
    
    if (result.success) {
      return {
        type: 'code',
        text: result.content,
        options: { language: this.detectLanguage(validation.sanitized) }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleWrite(args, message) {
    // Parse: /write <file_path> <content>
    if (args.length < 2) {
      return {
        type: 'text',
        text: '❓ Usage: /write <file_path> <content>\n\nExample: /write /tmp/test.txt "Hello World"',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const filePath = args[0];
    const content = args.slice(1).join(' ');
    
    const pathValidation = this.validator.validateFilePath(filePath);
    if (!pathValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${pathValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const contentValidation = this.validator.validateFileContent(content);
    if (!contentValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${contentValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Request confirmation
    return this.requestConfirmation(
      message.userId,
      'file_write',
      { filePath: pathValidation.sanitized, content },
      `Write to file: ${pathValidation.sanitized}\nContent (${content.length} chars): ${content.substring(0, 100)}...`
    );
  }
  
  async handleEdit(args, message) {
    // Parse: /edit <file_path> <search> <replace>
    if (args.length < 3) {
      return {
        type: 'text',
        text: '❓ Usage: /edit <file_path> <search> <replace>\n\nExample: /edit /tmp/test.txt "old" "new"',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const filePath = args[0];
    const search = args[1];
    const replace = args.slice(2).join(' ');
    
    const pathValidation = this.validator.validateFilePath(filePath);
    if (!pathValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${pathValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Request confirmation
    return this.requestConfirmation(
      message.userId,
      'file_edit',
      { 
        filePath: pathValidation.sanitized, 
        edit: { type: 'replace', search, replace }
      },
      `Edit file: ${pathValidation.sanitized}\nReplace "${search}" with "${replace}"`
    );
  }
  
  async handleDelete(args, message) {
    const filePath = args.join(' ');
    
    if (!filePath) {
      return {
        type: 'text',
        text: '❓ Usage: /delete <file_path>\n\nExample: /delete /tmp/test.txt',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const validation = this.validator.validateFilePath(filePath);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Request confirmation
    return this.requestConfirmation(
      message.userId,
      'file_delete',
      { filePath: validation.sanitized },
      `⚠️ Delete file: ${validation.sanitized}\n\nThis action cannot be undone!`
    );
  }
  
  async handleList(args, message) {
    const dirPath = args.join(' ') || '.';
    
    const validation = this.validator.validateFilePath(dirPath);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const result = await this.executor.listDirectory(validation.sanitized);
    
    if (result.success) {
      const entries = result.entries
        .slice(0, 50)
        .map(e => `${e.type === 'directory' ? '📁' : '📄'} ${e.name}`)
        .join('\n');
      
      return {
        type: 'text',
        text: `📂 ${validation.sanitized}\n\n${entries}\n\n_Total: ${result.count} entries_`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleGrep(args, message) {
    // Parse: /grep <pattern> [directory]
    if (args.length < 1) {
      return {
        type: 'text',
        text: '❓ Usage: /grep <pattern> [directory]\n\nExample: /grep "console.log" /home/riadhi/src',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const pattern = args[0];
    const dirPath = args[1] || this.config.qwen.workDir;
    
    const patternValidation = this.validator.validatePattern(pattern, 'grep');
    if (!patternValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${patternValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const dirValidation = this.validator.validateFilePath(dirPath);
    if (!dirValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${dirValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const result = await this.executor.grep(patternValidation.sanitized, dirValidation.sanitized);
    
    if (result.success) {
      if (result.totalMatches === 0) {
        return {
          type: 'text',
          text: `🔍 No matches found for "${pattern}" in ${dirValidation.sanitized}`,
          options: { parseMode: 'Markdown' }
        };
      }
      
      const matches = result.matches
        .slice(0, 20)
        .map(m => `${m.file}:${m.line}\n  ${m.content.substring(0, 100)}`)
        .join('\n\n');
      
      return {
        type: 'text',
        text: `🔍 Found ${result.totalMatches} matches for "${pattern}"\n\n${matches}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleGlob(args, message) {
    // Parse: /glob <pattern> [directory]
    if (args.length < 1) {
      return {
        type: 'text',
        text: '❓ Usage: /glob <pattern> [directory]\n\nExample: /glob "*.js" /home/riadhi/src',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const pattern = args[0];
    const dirPath = args[1] || this.config.qwen.workDir;
    
    const patternValidation = this.validator.validatePattern(pattern, 'glob');
    if (!patternValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${patternValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const dirValidation = this.validator.validateFilePath(dirPath);
    if (!dirValidation.valid) {
      return {
        type: 'text',
        text: `❌ ${dirValidation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const result = await this.executor.glob(patternValidation.sanitized, dirValidation.sanitized);
    
    if (result.success) {
      if (result.totalFiles === 0) {
        return {
          type: 'text',
          text: `📁 No files found matching "${pattern}" in ${dirValidation.sanitized}`,
          options: { parseMode: 'Markdown' }
        };
      }
      
      const files = result.files
        .slice(0, 50)
        .map(f => `📄 ${f}`)
        .join('\n');
      
      return {
        type: 'text',
        text: `📁 Found ${result.totalFiles} files matching "${pattern}"\n\n${files}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleShell(args, message) {
    const command = args.join(' ');
    
    if (!command) {
      return {
        type: 'text',
        text: '❓ Usage: /shell <command>\n\nExample: /shell ls -la',
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Validate command against allowlist
    const validation = this.validator.validateCommand(command);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Request confirmation for shell commands
    return this.requestConfirmation(
      message.userId,
      'shell_exec',
      { command: validation.sanitized, options: {} },
      `⚠️ Execute shell command:\n\`${validation.sanitized}\`\n\nShell commands can modify system state. Proceed with caution.`
    );
  }
  
  async handleGit(args, message) {
    // Parse: /git <operation> [params]
    if (args.length < 1) {
      return {
        type: 'text',
        text: '❓ Usage: /git <operation> [params]\n\nOperations: status, log, diff, branch, add, commit, push, pull',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const operation = args[0];
    const params = args.slice(1);
    
    // Parse parameters
    const parsedParams = {};
    if (operation === 'commit' && params[0]) {
      parsedParams.message = params.join(' ');
    } else if (operation === 'log') {
      parsedParams.limit = parseInt(params[0], 10) || 10;
    }
    
    const validation = this.validator.validateGitOperation(operation, parsedParams);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    // Check if operation requires confirmation
    if (['push', 'reset'].includes(operation) && 
        (parsedParams.force || parsedParams.mode === 'hard')) {
      return this.requestConfirmation(
        message.userId,
        'git_operation',
        { operation, params: parsedParams },
        `⚠️ Git ${operation} with potentially destructive options.\n\n${validation.warning || ''}`
      );
    }
    
    const result = await this.executor.git(operation, parsedParams);
    
    if (result.success) {
      return {
        type: 'code',
        text: result.output || '(no output)',
        options: { language: 'bash' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}\n\n${result.stderr || ''}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleAgent(args, message) {
    // Parse: /agent <type> <task>
    if (args.length < 2) {
      return {
        type: 'text',
        text: '❓ Usage: /agent <type> <task>\n\nExample: /agent review "Review the changes in src/"',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const agentType = args[0];
    const task = args.slice(1).join(' ');
    
    const result = await this.executor.launchAgent(agentType, task);
    
    if (result.success) {
      return {
        type: 'text',
        text: `🤖 Agent "${agentType}"\n\n${result.result}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleStatus(args, message) {
    const sessionStats = this.sessionManager.getStats();
    const authStats = this.authManager.getStats();
    const allowlistStats = this.allowlistManager.getStats();
    const auditStats = this.auditLogger?.getStats() || { entries: 0, size: 0 };
    
    const status = `📊 *System Status*\n\n` +
      `*Sessions:*\n` +
      `• Active: ${sessionStats.activeSessions}\n` +
      `• Pending confirmations: ${sessionStats.pendingConfirmations}\n\n` +
      `*Security:*\n` +
      `• Allowed users: ${authStats.allowedUsers}\n` +
      `• Admin users: ${authStats.adminUsers}\n` +
      `• Blocked commands: ${allowlistStats.blockedCommandsCount}\n\n` +
      `*Audit Log:*\n` +
      `• Entries: ${auditStats.entries}\n` +
      `• Size: ${(auditStats.size / 1024).toFixed(2)} KB\n\n` +
      `*Uptime:*\n` +
      `• ${formatDuration(process.uptime() * 1000)}`;
    
    return {
      type: 'text',
      text: status,
      options: { parseMode: 'Markdown' }
    };
  }
  
  async handleInfo(args, message) {
    const filePath = args.join(' ');
    
    if (!filePath) {
      return {
        type: 'text',
        text: '❓ Usage: /info <file_path>\n\nExample: /info /home/riadhi/package.json',
        options: { parseMode: 'Markdown' }
      };
    }
    
    const validation = this.validator.validateFilePath(filePath);
    if (!validation.valid) {
      return {
        type: 'text',
        text: `❌ ${validation.error}`,
        options: { parseMode: 'Markdown' }
      };
    }
    
    const result = await this.executor.getFileInfo(validation.sanitized);
    
    if (result.success) {
      const info = result.info;
      const infoText = `📄 *File Info*\n\n` +
        `*Path:* ${info.path}\n` +
        `*Type:* ${info.type}\n` +
        `*Size:* ${info.size} bytes\n` +
        `*Created:* ${new Date(info.created).toLocaleString()}\n` +
        `*Modified:* ${new Date(info.modified).toLocaleString()}\n` +
        `*Permissions:* ${info.permissions}`;
      
      return {
        type: 'text',
        text: infoText,
        options: { parseMode: 'Markdown' }
      };
    }
    
    return {
      type: 'text',
      text: `❌ ${result.error}`,
      options: { parseMode: 'Markdown' }
    };
  }
  
  /**
   * Detect language from file extension
   * @param {string} filePath - File path
   * @returns {string} Language hint
   */
  detectLanguage(filePath) {
    const ext = filePath.split('.').pop().toLowerCase();
    const languageMap = {
      'js': 'javascript',
      'ts': 'typescript',
      'py': 'python',
      'rb': 'ruby',
      'java': 'java',
      'go': 'go',
      'rs': 'rust',
      'c': 'c',
      'cpp': 'cpp',
      'h': 'c',
      'hpp': 'cpp',
      'cs': 'csharp',
      'php': 'php',
      'swift': 'swift',
      'kt': 'kotlin',
      'scala': 'scala',
      'sh': 'bash',
      'bash': 'bash',
      'zsh': 'zsh',
      'json': 'json',
      'xml': 'xml',
      'html': 'html',
      'css': 'css',
      'scss': 'scss',
      'sql': 'sql',
      'md': 'markdown',
      'yaml': 'yaml',
      'yml': 'yaml',
      'toml': 'toml',
      'ini': 'ini',
      'env': 'ini',
      'log': '',
      'txt': ''
    };
    
    return languageMap[ext] || '';
  }
}

module.exports = CommandHandler;

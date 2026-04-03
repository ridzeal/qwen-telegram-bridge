/**
 * Telegram Bot Handler - Manages Telegram bot interactions using grammy
 */

const { Bot, InlineKeyboard } = require('grammy');
const { escapeMarkdown, formatCodeBlock, truncate } = require('../utils/helpers');
const fs = require('fs');
const path = require('path');

// Lock file to prevent multiple instances from polling
const LOCK_FILE = path.join(__dirname, '../../.telegram-polling.lock');
const PID = process.pid;

class TelegramBotHandler {
  constructor(config, commandHandler, auditLogger) {
    this.config = config;
    this.commandHandler = commandHandler;
    this.auditLogger = auditLogger;
    this.token = process.env.TELEGRAM_BOT_TOKEN;

    if (!this.token) {
      throw new Error('TELEGRAM_BOT_TOKEN environment variable is required');
    }

    // Check if another instance is already polling
    this.isPrimary = this.acquireLock();
    
    if (!this.isPrimary) {
      console.log('⚠️ Another instance is already polling Telegram. This instance will skip polling.');
      console.log('💡 To make this instance primary, stop the other one first.');
    }

    // Initialize bot using grammy - only start polling if primary
    this.bot = new Bot(this.token);

    this.setupHandlers();
  }

  /**
   * Acquire lock for polling
   * @returns {boolean} True if this instance got the lock
   */
  acquireLock() {
    try {
      if (fs.existsSync(LOCK_FILE)) {
        const existingPid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
        
        // Check if the existing PID is still running
        try {
          process.kill(existingPid, 0);
          // Process is still running, we're not primary
          console.log(`ℹ️ Lock held by PID ${existingPid}`);
          return false;
        } catch (e) {
          // Process is dead, stale lock - take over
          console.log(`ℹ️ Stale lock from PID ${existingPid}, taking over...`);
        }
      }
      
      // Acquire lock
      fs.writeFileSync(LOCK_FILE, PID.toString(), 'utf8');
      console.log(`✅ Acquired polling lock (PID: ${PID})`);
      
      // Clean up lock on exit
      process.on('exit', () => this.releaseLock());
      process.on('SIGINT', () => this.releaseLock());
      process.on('SIGTERM', () => this.releaseLock());
      
      return true;
    } catch (error) {
      console.error('⚠️ Failed to acquire lock:', error.message);
      return false;
    }
  }

  /**
   * Release polling lock
   */
  releaseLock() {
    try {
      if (fs.existsSync(LOCK_FILE)) {
        const currentPid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
        if (currentPid === PID) {
          fs.unlinkSync(LOCK_FILE);
          console.log('🔓 Released polling lock');
        }
      }
    } catch (e) {
      // Ignore cleanup errors
    }
  }

  /**
   * Set up message handlers
   */
  setupHandlers() {
    // Handle all messages (text and non-text)
    this.bot.on('message', async (ctx) => {
      try {
        const msg = ctx.message;
        const text = msg.text || msg.caption || '';
        
        if (!text) {
          await ctx.reply('❌ Please send text messages only.');
          return;
        }
        
        const response = await this.commandHandler.handleCommand({
          type: 'message',
          userId: msg.from.id,
          chatId: msg.chat.id,
          text: text,
          username: msg.from.username,
          firstName: msg.from.first_name
        });

        if (response) {
          await this.sendResponse(ctx, response);
        }
      } catch (error) {
        this.auditLogger?.logError('message_handler', error, { msgId: ctx.msgId });
        console.error('Message handler error:', error);
        await ctx.reply('❌ An error occurred while processing your message.');
      }
    });

    // Handle /start command
    this.bot.command('start', async (ctx) => {
      try {
        const response = await this.commandHandler.handleCommand({
          type: 'message',
          userId: ctx.from.id,
          chatId: ctx.chat.id,
          text: '/start',
          username: ctx.from.username,
          firstName: ctx.from.first_name
        });
        if (response) {
          await this.sendResponse(ctx, response);
        }
      } catch (error) {
        console.error('Start command error:', error);
      }
    });

    // Handle callback queries (button clicks)
    this.bot.on('callback_query:data', async (ctx) => {
      try {
        const data = ctx.callbackQuery.data;
        const [action, ...args] = data.split(':');

        let response;

        switch (action) {
          case 'confirm':
            response = await this.commandHandler.handleCommand({
              type: 'confirmation',
              userId: ctx.from.id,
              chatId: ctx.message.chat.id,
              confirmationId: args[0],
              confirmed: true
            });
            break;

          case 'cancel':
            response = await this.commandHandler.handleCommand({
              type: 'confirmation',
              userId: ctx.from.id,
              chatId: ctx.message.chat.id,
              confirmationId: args[0],
              confirmed: false
            });
            break;

          default:
            response = {
              text: `Unknown action: ${action}`,
              type: 'text'
            };
        }

        // Answer callback query
        await ctx.answerCallbackQuery({
          text: response?.text || 'Processed'
        });

        // Send response if any
        if (response && response.type !== 'none') {
          await this.sendResponse(ctx, response);
        }
      } catch (error) {
        this.auditLogger?.logError('callback_handler', error);
        await ctx.answerCallbackQuery({ text: 'Error processing request' });
      }
    });

    // Handle errors
    this.bot.catch((error) => {
      this.auditLogger?.logError('telegram_bot', error);
      console.error('Telegram Bot Error:', error);
    });

    console.log('✅ Telegram bot initialized');
  }

  /**
   * Set up bot commands
   */
  async setupCommands() {
    const commands = [
      { command: 'start', description: 'Start the bot' },
      { command: 'help', description: 'Show available commands' },
      { command: 'read', description: 'Read a file' },
      { command: 'write', description: 'Write to a file' },
      { command: 'edit', description: 'Edit a file' },
      { command: 'ls', description: 'List directory' },
      { command: 'grep', description: 'Search in files' },
      { command: 'glob', description: 'Find files by pattern' },
      { command: 'shell', description: 'Execute shell command' },
      { command: 'git', description: 'Git operations' },
      { command: 'agent', description: 'Launch an agent' },
      { command: 'status', description: 'Show system status' },
      { command: 'info', description: 'Get file info' }
    ];

    try {
      await this.bot.api.setMyCommands(commands);
      console.log('✅ Bot commands registered');
    } catch (error) {
      console.warn('⚠️ Failed to set bot commands (will retry on next start):', error.message);
    }
  }

  /**
   * Send response directly to a chat (for streaming updates)
   * @param {number} chatId - Telegram chat ID
   * @param {object} response - Response object
   * @returns {Promise<void>}
   */
  async sendResponseDirect(chatId, response) {
    if (!response) return;
    
    const { text, options = {} } = response;
    
    try {
      await this.bot.api.sendMessage(chatId, text, {
        parse_mode: options.parse_mode || 'Markdown',
        ...options
      });
    } catch (error) {
      // Ignore errors for streaming updates (they're non-critical)
      console.debug('[Telegram] Skip streaming update:', error.message);
    }
  }

  /**
   * Send response to Telegram
   * @param {object} ctx - Grammy context
   * @param {object} response - Response object
   */
  async sendResponse(ctx, response) {
    if (!response) return;

    const { type, text, options = {} } = response;

    try {
      switch (type) {
        case 'text':
          await this.sendMessage(ctx, text, options);
          break;

        case 'code':
          await this.sendCodeBlock(ctx, text, options.language);
          break;

        case 'file':
          await this.sendFile(ctx, text, options.filename);
          break;

        case 'confirmation':
          await this.sendConfirmation(ctx, text, options);
          break;

        case 'inline_keyboard':
          await this.sendWithKeyboard(ctx, text, options.keyboard);
          break;

        default:
          await this.sendMessage(ctx, text, options);
      }
    } catch (error) {
      // Handle Telegram API errors (e.g., message too long)
      if (error.description?.includes('too long')) {
        // Split and send as multiple messages
        const chunks = this.splitMessage(text);
        for (const chunk of chunks) {
          await this.sendMessage(ctx, chunk, options);
        }
      } else {
        throw error;
      }
    }
  }

  /**
   * Send text message
   * @param {object} ctx - Grammy context
   * @param {string} text - Message text
   * @param {object} options - Additional options
   */
  async sendMessage(ctx, text, options = {}) {
    const parseMode = options.parse_mode || 'Markdown';
    
    await ctx.reply(text, {
      parse_mode: parseMode,
      ...options
    });
  }

  /**
   * Send code block
   * @param {object} ctx - Grammy context
   * @param {string} code - Code to send
   * @param {string} language - Language hint
   */
  async sendCodeBlock(ctx, code, language = '') {
    const truncated = truncate(code, 3500);
    const text = '```' + language + '\n' + truncated + '\n```';

    await ctx.reply(text, {
      parse_mode: 'Markdown'
    });
  }

  /**
   * Send file
   * @param {object} ctx - Grammy context
   * @param {string} filePath - Path to file
   * @param {string} filename - Filename for Telegram
   */
  async sendFile(ctx, filePath, filename) {
    const fileStream = require('fs').createReadStream(filePath);

    await ctx.replyWithDocument({
      source: fileStream,
      filename: filename || require('path').basename(filePath)
    });
  }

  /**
   * Send confirmation request
   * @param {object} ctx - Grammy context
   * @param {string} text - Confirmation message
   * @param {object} options - Options including confirmationId
   */
  async sendConfirmation(ctx, text, options) {
    const keyboard = new InlineKeyboard()
      .text('✅ Confirm', `confirm:${options.confirmationId}`)
      .text('❌ Cancel', `cancel:${options.confirmationId}`);

    await ctx.reply(text, {
      parse_mode: 'Markdown',
      reply_markup: keyboard
    });
  }

  /**
   * Send message with inline keyboard
   * @param {object} ctx - Grammy context
   * @param {string} text - Message text
   * @param {array} keyboard - Inline keyboard layout
   */
  async sendWithKeyboard(ctx, text, keyboard) {
    const inlineKeyboard = new InlineKeyboard();
    // Keyboard format: [[{text, callback_data}, ...], ...]
    keyboard.forEach((row, rowIndex) => {
      row.forEach((btn, btnIndex) => {
        inlineKeyboard.text(btn.text, btn.callback_data || btn.data);
      });
    });

    await ctx.reply(text, {
      parse_mode: 'Markdown',
      reply_markup: inlineKeyboard
    });
  }

  /**
   * Split long message into chunks
   * @param {string} text - Text to split
   * @param {number} chunkSize - Size of each chunk
   * @returns {string[]} Array of message chunks
   */
  splitMessage(text, chunkSize = 4000) {
    const chunks = [];
    let remaining = text;

    while (remaining.length > chunkSize) {
      // Find last newline within chunk size
      let splitIndex = remaining.lastIndexOf('\n', chunkSize);
      if (splitIndex === -1 || splitIndex < chunkSize / 2) {
        splitIndex = chunkSize;
      }

      chunks.push(remaining.substring(0, splitIndex));
      remaining = remaining.substring(splitIndex);
    }

    if (remaining.length > 0) {
      chunks.push(remaining);
    }

    return chunks;
  }

  /**
   * Send typing indicator
   * @param {object} ctx - Grammy context
   */
  async sendTyping(ctx) {
    await ctx.replyWithChatAction('typing');
  }

  /**
   * Get bot info
   * @returns {object} Bot information
   */
  async getBotInfo() {
    return this.bot.api.getMe();
  }

  /**
   * Start the bot
   */
  async start() {
    // Set up commands (with timeout)
    try {
      await Promise.race([
        this.setupCommands(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 10000))
      ]);
    } catch (error) {
      console.warn('⚠️ Command setup timed out or failed, continuing anyway...');
    }
    
    // Only start polling if this is the primary instance
    if (this.isPrimary) {
      this.bot.start();
      console.log('🤖 Telegram bot started (PRIMARY - polling enabled)');
    } else {
      console.log('🤖 Telegram bot started (SECONDARY - polling disabled)');
    }
  }
}

module.exports = TelegramBotHandler;

# Qwen Telegram Bridge

A secure, production-ready bridge that connects Telegram to Qwen Code AI. Send messages to your Telegram bot and get intelligent responses powered by Qwen Code's full capabilities.

## Features

### 🤖 AI-Powered Chat
- **Natural Language Processing** - Just send any message and Qwen Code will understand and respond
- **Conversation Continuity** - Maintains context across messages for coherent conversations
- **Streaming Responses** - See responses as they're generated, not just at completion
- **Progress Indicators** - Get updates during long operations

### 🛠️ Direct Commands
| Command | Description |
|---------|-------------|
| `/read <path>` | Read a file |
| `/write <path> <content>` | Write to a file |
| `/edit <path> <search> <replace>` | Edit a file |
| `/delete <path>` | Delete a file |
| `/ls [path]` | List directory |
| `/grep <pattern> [path]` | Search in files |
| `/glob <pattern> [path]` | Find files by pattern |
| `/shell <command>` | Execute shell command |
| `/git <operation>` | Git operations |
| `/agent <type> <task>` | Launch specialized agents |
| `/status` | Show system status |

### 🔒 Security
- **User Authentication** - Telegram user ID allowlist
- **Command Allowlisting** - Block dangerous commands
- **Path Restrictions** - Limit file operations to specific directories
- **Rate Limiting** - Prevent abuse
- **Session Management** - Track and timeout user sessions
- **Audit Logging** - Comprehensive logging of all operations
- **Polling Lock** - Prevent multiple instances from conflicting

### 📊 Monitoring
- Health check endpoint
- Status endpoint with metrics
- File-based audit logs
- PM2 integration for process management

## Quick Start

### Prerequisites
- Node.js >= 18.0.0
- A Telegram Bot Token (from [@BotFather](https://t.me/BotFather))
- Qwen Code CLI installed

### 1. Create a Telegram Bot
1. Open Telegram and search for [@BotFather](https://t.me/BotFather)
2. Send `/newbot` and follow the instructions
3. Save the bot token you receive

### 2. Get Your Telegram User ID
1. Search for [@userinfobot](https://t.me/userinfobot) on Telegram
2. Start a chat and it will show your user ID
3. Save this ID for configuration

### 3. Install Dependencies
```bash
git clone <your-repo-url>
cd qwen-telegram-bridge
npm install
```

### 4. Configure Environment
```bash
cp .env.example .env
```

Edit `.env` with your settings:
```bash
# Required: Your bot token from BotFather
TELEGRAM_BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz

# Required: Your Telegram user ID
ALLOWED_USER_IDS=123456789

# Optional: Admin user IDs
ADMIN_USER_IDS=123456789

# Optional: Allowed file paths
ALLOWED_PATHS=/home/user,/tmp,/var/tmp

# Optional: Qwen CLI path (default: /home/linuxbrew/.linuxbrew/bin/qwen)
QWEN_CLI_PATH=/path/to/qwen
```

### 5. Start the Bridge
```bash
npm start
```

### 6. Test the Bot
1. Open Telegram and find your bot
2. Send `/start` to begin
3. Try commands like `/help`, `/ls`, or just send a message

## Production Deployment

### Using PM2 (Recommended)
```bash
npm install -g pm2
pm2 start src/index.js --name qwen-bridge
pm2 save
pm2 startup
```

### Using Docker
```bash
docker build -t qwen-telegram-bridge .
docker run -d \
  --name qwen-bridge \
  -p 3000:3000 \
  -v /home/user:/home/user \
  --env-file .env \
  qwen-telegram-bridge
```

### Using systemd
Create `/etc/systemd/system/qwen-telegram-bridge.service`:
```ini
[Unit]
Description=Qwen Telegram Bridge
After=network.target

[Service]
Type=simple
User=youruser
WorkingDirectory=/path/to/qwen-telegram-bridge
ExecStart=/usr/bin/node src/index.js
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Enable and start:
```bash
sudo systemctl enable qwen-telegram-bridge
sudo systemctl start qwen-telegram-bridge
```

## Architecture

```
┌─────────────────┐     ┌──────────────────────┐     ┌─────────────────────┐
│   Telegram      │     │   Bridge Server      │     │   Qwen Code CLI     │
│   Bot API       │────▶│   (Node.js)          │────▶│   (AI Operations)   │
│                 │◀────│                      │◀────│                     │
└─────────────────┘     └──────────────────────┘     └─────────────────────┘
                              │
                              ▼
                    ┌──────────────────────┐
                    │   Security Layer     │
                    │   - Auth             │
                    │   - Allowlists       │
                    │   - Confirmations    │
                    │   - Rate Limiting    │
                    └──────────────────────┘
                              │
                              ▼
                    ┌──────────────────────┐
                    │   Audit Logger       │
                    │   - File-based       │
                    │   - JSON format      │
                    └──────────────────────┘
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check |
| `/status` | GET | System status (requires X-API-Token header) |

## Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `TELEGRAM_BOT_TOKEN` | Bot token from BotFather | Required |
| `ALLOWED_USER_IDS` | Comma-separated user IDs | Empty (dev mode) |
| `ADMIN_USER_IDS` | Admin user IDs | Empty |
| `ALLOWED_PATHS` | Allowed file paths | `/home/user,/tmp,/var/tmp` |
| `BLOCKED_COMMANDS` | Blocked shell commands | See config |
| `ALLOWED_COMMANDS` | Allowed shell commands | Empty (all non-blocked) |
| `SESSION_TIMEOUT` | Session timeout (ms) | 1800000 |
| `CONFIRMATION_TIMEOUT` | Confirmation timeout (ms) | 300000 |
| `RATE_LIMIT` | Requests per minute | 60 |
| `PORT` | Server port | 3000 |
| `HOST` | Server host | 127.0.0.1 |
| `QWEN_WORKDIR` | Working directory | Current directory |
| `QWEN_CLI_PATH` | Path to Qwen CLI | `/home/linuxbrew/.linuxbrew/bin/qwen` |
| `MAX_OUTPUT_LENGTH` | Max output length | 4000 |

## Monitoring

### Health Check
```bash
curl http://localhost:3000/health
```

Response:
```json
{
  "status": "healthy",
  "uptime": 3600.5,
  "timestamp": "2024-01-15T10:30:00.000Z",
  "sessions": 3,
  "pendingConfirmations": 1
}
```

### Audit Logs
Audit logs are stored in `logs/audit/audit.log` in JSON format.

## Troubleshooting

### Bot doesn't respond
1. Check if `TELEGRAM_BOT_TOKEN` is correct
2. Verify your user ID is in `ALLOWED_USER_IDS`
3. Check logs for errors: `pm2 logs qwen-bridge`

### 409 Conflict Error
Multiple bot instances are polling Telegram. Only one instance should run at a time. The bridge includes automatic lock file detection to prevent this.

### Commands are blocked
1. Review `BLOCKED_COMMANDS` configuration
2. Check `ALLOWED_COMMANDS` if set
3. Verify path is in `ALLOWED_PATHS`

## Security Best Practices

1. **Never commit `.env`** - Keep secrets out of version control
2. **Use specific allowed paths** - Don't allow root directory
3. **Block dangerous commands** - Especially `sudo`, `rm -rf /`, etc.
4. **Enable confirmations** - For all write/delete operations
5. **Monitor audit logs** - Regularly review for suspicious activity
6. **Use HTTPS** - For webhook mode in production
7. **Rotate bot token** - If compromised, regenerate via BotFather
8. **Limit admin users** - Only trusted users should have admin access

## License

MIT - See [LICENSE](LICENSE) for details.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

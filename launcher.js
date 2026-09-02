const { fork } = require('child_process');
const path = require('path');
const appConfig = require('./config.json');

// ============ CONFIGURATION ============
// Option 1 (string): All bots get this name + number: 'dream' → dream1, dream2, dream3
// Option 2 (array): Each bot gets its own name. If not enough names, last one gets numbers.

// Read command line arguments for specific bot names
const cliArgs = process.argv.slice(2);
let BOT_NAMES = [];

if (cliArgs.length > 0 && isNaN(parseInt(cliArgs[0]))) {
    // If we passed names like "npm run bots myBot anotherBot"
    BOT_NAMES = cliArgs;
} else {
    // Fallback to the config list
    BOT_NAMES = appConfig.usernames;
}

const count = BOT_NAMES.length;

// Generate usernames
function generateUsernames(count) {
    if (Array.isArray(BOT_NAMES)) {
        const names = [];
        for (let i = 0; i < count; i++) {
            if (i < BOT_NAMES.length) {
                names.push(BOT_NAMES[i]);
            } else {
                // Not enough names — use last name + numbers
                const base = BOT_NAMES[BOT_NAMES.length - 1];
                const extra = i - BOT_NAMES.length + 2;
                names.push(`${base}${extra}`);
            }
        }
        return names;
    } else {
        // String mode: baseName1, baseName2, etc.
        if (count === 1) return [BOT_NAMES];
        return Array.from({ length: count }, (_, i) => `${BOT_NAMES}${i + 1}`);
    }
}

const usernames = generateUsernames(count);
const allNames = usernames.join(',');

console.log(`\n🤖 Launching ${count} bot(s): ${usernames.join(', ')}\n`);

const children = [];

async function launch() {
    const servers = appConfig.servers || [{ host: appConfig.host, port: appConfig.port }];

    for (const server of servers) {
        console.log(`\n🚀 Launching bots for server: ${server.host}:${server.port}\n`);

        for (let i = 0; i < count; i++) {
            const username = usernames[i];
            const botLogName = `${username}@${server.port}`;
            console.log(`  [Launcher] Starting bot #${i + 1}: ${username} on ${server.host}:${server.port}`);

            function startBotProcess() {
                const child = fork(path.join(__dirname, 'index.js'), [], {
                    env: {
                        ...process.env,
                        BOT_USERNAME: username,
                        BOT_FRIENDS: allNames,
                        BOT_HOST: server.host,
                        BOT_PORT: server.port
                    },
                    execArgv: ['--max-old-space-size=512'],
                    stdio: ['pipe', 'pipe', 'pipe', 'ipc']
                });

                child.stdout.on('data', (data) => {
                    const lines = data.toString().split('\n').filter(l => l.trim());
                    lines.forEach(line => console.log(`[${botLogName}] ${line}`));
                });

                child.stderr.on('data', (data) => {
                    const lines = data.toString().split('\n').filter(l => l.trim());
                    lines.forEach(line => {
                        if (line.includes('DeprecationWarning')) return;
                        if (line.includes('trace-deprecation')) return;
                        if (line.includes('physicTick')) return;
                        console.error(`[${botLogName}] ${line}`);
                    });
                });

                child.on('exit', (code) => {
                    console.log(`[${botLogName}] Process exited with code ${code}. Restarting in 1s...`);
                    // מנקה את הילד הישן מהמערך
                    const idx = children.indexOf(child);
                    if (idx > -1) children.splice(idx, 1);

                    // מריץ מחדש אחרי שניה למקרה של קריסת תהליך (Process crash)
                    setTimeout(() => startBotProcess(), 1000);
                });

                children.push(child);
            }

            startBotProcess();

            // 10 second gap between launches to avoid throttling and start them faster
            await new Promise(r => setTimeout(r, 10000));
        }
    }

    console.log(`\n✅ All ${children.length} bots launched! Press Ctrl+C to stop all.\n`);
}

process.on('SIGINT', () => {
    console.log('\n[Launcher] Shutting down all bots...');
    children.forEach(child => child.kill());
    setTimeout(() => process.exit(), 500);
});

launch();

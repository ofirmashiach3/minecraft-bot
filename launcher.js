const { fork } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');
const configPath = path.join(__dirname, 'config.json');
let appConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

function updateConfigUsernames() {
    try {
        const currentNames = children.map(c => c.name);
        const configData = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        configData.usernames = currentNames;
        fs.writeFileSync(configPath, JSON.stringify(configData, null, 4));
        appConfig = configData;
    } catch (e) {
        console.error('Failed to update config.json:', e);
    }
}

const DASHBOARD_PORT = 3001;
let sseClients = [];
let isBotRunning = true;
let currentFollowTarget = null;
let currentFriends = [];
let currentEnemies = [];
let globalPvpMode = false;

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
let allNames = usernames.join(',');

console.log(`\n🤖 Launching ${count} bot(s): ${usernames.join(', ')}\n`);

const children = [];

function broadcastActiveBots() {
    const activeBots = children.map(c => c.name);
    sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'activeBots', bots: activeBots })}\n\n`); } catch(e){} });
    children.forEach(c => {
        if (c.process.connected) {
            try { c.process.send({ type: 'updateActiveBots', bots: activeBots }); } catch(e){}
        }
    });
}

function startBotProcess(username, host, port) {
    const botLogName = `${username}@${port}`;
    console.log(`  [Launcher] Starting bot: ${username} on ${host}:${port}`);

    // Update allNames for new bots
    const currentNames = children.map(c => c.name);
    if (!currentNames.includes(username)) currentNames.push(username);
    allNames = currentNames.join(',');

    const child = fork(path.join(__dirname, 'index.js'), [], {
        env: {
            ...process.env,
            BOT_USERNAME: username,
            BOT_FRIENDS: allNames,
            BOT_HOST: host,
            BOT_PORT: port
        },
        execArgv: ['--max-old-space-size=192'],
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

    child.on('message', (msg) => {
        if (msg.type === 'sse') {
            const data = msg.data;
            sseClients.forEach(c => { try { c.write(`data: ${data}\n\n`); } catch(e){} });
            
            try {
                const parsed = JSON.parse(data);
                if (parsed.type === 'lists') {
                    currentFriends = parsed.friends || [];
                    currentEnemies = parsed.enemies || [];
                }
            } catch(e) {}
        }
    });

    child.on('exit', (code) => {
        console.log(`[${botLogName}] Process exited with code ${code}.`);
        const idx = children.findIndex(c => c.process === child);
        if (idx > -1) {
            children.splice(idx, 1);
            broadcastActiveBots();
        }

        if (isBotRunning && !child.intentionallyKilled) {
            console.log(`[${botLogName}] Restarting in 1s...`);
            setTimeout(() => startBotProcess(username, host, port), 1000);
        }
    });

    child.on('error', (err) => {
        if (err.code === 'EPIPE') return; // Ignore IPC pipe errors
        console.error(`[${botLogName}] Child process error:`, err);
    });

    children.push({ name: username, process: child });
    broadcastActiveBots();
}

async function launch() {
    const servers = appConfig.servers || [{ host: appConfig.host, port: appConfig.port }];

    for (const server of servers) {
        console.log(`\n🚀 Launching bots for server: ${server.host}:${server.port}\n`);

        for (let i = 0; i < count; i++) {
            const username = usernames[i];
            if (isBotRunning) {
                startBotProcess(username, server.host, server.port);
                await new Promise(r => setTimeout(r, 10000));
            }
        }
    }
    console.log(`\n✅ Launcher ready. Dashboard running on http://localhost:${DASHBOARD_PORT}\n`);
}

function startDashboard() {
    const server = http.createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method === 'POST' && req.url === '/api/command') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const { command, target } = JSON.parse(body);
                    if (target && target !== 'all') {
                        const bot = children.find(c => c.name === target);
                        if (bot) bot.process.send({ type: 'command', command });
                    } else {
                        children.forEach(c => c.process.send({ type: 'command', command }));
                    }
                    res.writeHead(200);
                    res.end(JSON.stringify({ success: true }));
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/spawn') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const { botName } = JSON.parse(body);
                    if (botName && !children.find(c => c.name === botName)) {
                        const host = appConfig.servers ? appConfig.servers[0].host : '127.0.0.1';
                        const port = appConfig.servers ? appConfig.servers[0].port : 25565;
                        
                        // Tell existing bots that this new bot is a friend
                        children.forEach(c => c.process.send({ type: 'listAction', action: 'addFriend', name: botName }));
                        
                        startBotProcess(botName, host, port);
                        updateConfigUsernames();
                        res.writeHead(200);
                        res.end(JSON.stringify({ success: true }));
                    } else {
                        res.writeHead(400);
                        res.end(JSON.stringify({ error: 'Name required or bot already exists' }));
                    }
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }
        
        if (req.method === 'POST' && req.url === '/api/start') {
            isBotRunning = true;
            launch(); // Restart bots
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, status: 'started' }));
            sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'status', status: 'started' })}\n\n`); } catch(e){} });
            return;
        }
        
        if (req.method === 'POST' && req.url === '/api/stop') {
            isBotRunning = false;
            children.forEach(c => c.process.kill());
            children.length = 0;
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, status: 'stopped' }));
            sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'status', status: 'stopped' })}\n\n`); } catch(e){} });
            broadcastActiveBots();
            return;
        }

        if (req.method === 'POST' && req.url === '/api/kill') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const { botName } = JSON.parse(body);
                    const idx = children.findIndex(c => c.name === botName);
                    if (idx > -1) {
                        children[idx].process.intentionallyKilled = true;
                        children[idx].process.kill();
                        children.splice(idx, 1);
                        updateConfigUsernames();
                        res.writeHead(200);
                        res.end(JSON.stringify({ success: true }));
                        broadcastActiveBots();
                    } else {
                        res.writeHead(404);
                        res.end(JSON.stringify({ error: 'Bot not found' }));
                    }
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/lists') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    children.forEach(c => c.process.send({ type: 'listAction', action: data.type, name: data.name }));
                    res.writeHead(200);
                    res.end(JSON.stringify({ success: true }));
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/follow') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    currentFollowTarget = data.name;
                    children.forEach(c => c.process.send({ type: 'follow', name: data.name }));
                    res.writeHead(200);
                    res.end(JSON.stringify({ success: true, followTarget: currentFollowTarget }));
                    sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'follow', followTarget: currentFollowTarget })}\n\n`); } catch(e){} });
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/leader') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    children.forEach(c => c.process.send({ type: 'setLeader', name: data.name }));
                    res.writeHead(200);
                    res.end(JSON.stringify({ success: true }));
                    sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'leader', leaderName: data.name })}\n\n`); } catch(e){} });
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/pvp') {
            globalPvpMode = !globalPvpMode;
            children.forEach(c => c.process.send({ type: 'setPvpMode', mode: globalPvpMode }));
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, pvpMode: globalPvpMode }));
            sseClients.forEach(c => { try { c.write(`data: ${JSON.stringify({ type: 'pvpMode', mode: globalPvpMode })}\n\n`); } catch(e){} });
            return;
        }

        if (req.method === 'GET' && req.url === '/api/lists') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ friends: currentFriends, enemies: currentEnemies }));
            return;
        }

        if (req.url === '/events') {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
                'Access-Control-Allow-Origin': '*'
            });
            sseClients.push(res);
            req.on('close', () => {
                sseClients = sseClients.filter(c => c !== res);
            });
            
            const info = JSON.stringify({ type: 'info', botName: allNames, server: appConfig.servers ? appConfig.servers[0].host : 'unknown' });
            res.write(`data: ${info}\n\n`);
            res.write(`data: ${JSON.stringify({ type: 'status', status: isBotRunning ? 'started' : 'stopped' })}\n\n`);
            res.write(`data: ${JSON.stringify({ type: 'activeBots', bots: children.map(c => c.name) })}\n\n`);
            res.write(`data: ${JSON.stringify({ type: 'pvpMode', mode: globalPvpMode })}\n\n`);
            if (children.length > 0) children[0].process.send({ type: 'getLists' });
        } else {
            const htmlPath = path.join(__dirname, 'dashboard.html');
            fs.readFile(htmlPath, 'utf8', (err, data) => {
                if (err) {
                    res.writeHead(500);
                    res.end('Error loading dashboard');
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(data);
            });
        }
    });
    
    server.listen(DASHBOARD_PORT, () => {
        console.log(`[Dashboard] http://localhost:${DASHBOARD_PORT}`);
    }).on('error', (err) => {
        console.error('[Dashboard] Error:', err);
    });
}

startDashboard();


process.on('SIGINT', () => {
    console.log('\n[Launcher] Shutting down all bots...');
    children.forEach(c => c.process.kill());
    setTimeout(() => process.exit(), 500);
});

launch();

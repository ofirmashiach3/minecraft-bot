const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const pvp = require('mineflayer-pvp').plugin;
const collectBlock = require('mineflayer-collectblock').plugin;
const http = require('http');
const fs = require('fs');
const path = require('path');

// ============ DASHBOARD SERVER ============
const DASHBOARD_PORT = 3001;
let sseClients = [];
let currentBot = null;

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
                if (currentBot) {
                    try {
                        const { command } = JSON.parse(body);
                        currentBot.chat(command);
                        console.log(`[Dashboard] Sent command: ${command}`);
                        res.writeHead(200);
                        res.end(JSON.stringify({ success: true }));
                    } catch (e) {
                        res.writeHead(400);
                        res.end(JSON.stringify({ error: 'Bad request' }));
                    }
                } else {
                    res.writeHead(503);
                    res.end(JSON.stringify({ error: 'Bot not ready' }));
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
                    if (data.type === 'addFriend') FRIENDS.add(data.name);
                    if (data.type === 'removeFriend') FRIENDS.delete(data.name);
                    if (data.type === 'addEnemy') ENEMIES.add(data.name);
                    if (data.type === 'removeEnemy') ENEMIES.delete(data.name);
                    const listData = JSON.stringify({ friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) });
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(listData);
                    // Broadcast to other clients
                    broadcastToClients(JSON.stringify({ type: 'lists', friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) }));
                } catch (e) {
                    res.writeHead(400);
                    res.end(JSON.stringify({ error: 'Bad request' }));
                }
            });
            return;
        }

        if (req.method === 'GET' && req.url === '/api/lists') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) }));
            return;
        }

        if (req.url === '/events') {
            // SSE endpoint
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
            // Send bot info
            const info = JSON.stringify({ type: 'info', botName: config.username, server: config.host });
            res.write(`data: ${info}\n\n`);
        } else {
            // Serve dashboard.html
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
        if (err.code === 'EADDRINUSE') {
            console.log(`[Dashboard] Port ${DASHBOARD_PORT} in use (Dashboard is already hosted by another bot).`);
        } else {
            console.error('[Dashboard] Error:', err);
        }
    });
}

function broadcastToClients(dataStr) {
    if (process.send) {
        try { process.send({ type: 'sse', data: dataStr }); } catch(e){}
    }
    sseClients.forEach(c => {
        try { c.write(`data: ${dataStr}\n\n`); } catch(e){}
    });
}

function sendToClients(message) {
    const data = JSON.stringify({ type: 'log', message });
    broadcastToClients(data);
}

function sendMapData(bot) {
    if (!bot || !bot.entity) return;
    try {
        const pos = bot.entity.position;
        const radius = 16;
        const blocks = [];

        // Sample blocks every 2 blocks, relative to bot
        for (let x = -radius; x <= radius; x += 2) {
            for (let z = -radius; z <= radius; z += 2) {
                try {
                    const block = bot.blockAt(pos.offset(x, -1, z));
                    if (block && block.name !== 'air') {
                        blocks.push([x, z, block.name]);
                    }
                } catch (e) { }
            }
        }

        // Get nearby entities
        const entities = [];
        for (const id in bot.entities) {
            const e = bot.entities[id];
            if (!e || !e.isValid || e === bot.entity) continue;
            const dx = e.position.x - pos.x;
            const dz = e.position.z - pos.z;
            if (Math.abs(dx) > radius || Math.abs(dz) > radius) continue;
            entities.push([
                +(dx.toFixed(1)),
                +(dz.toFixed(1)),
                e.username || e.name || '???',
                e.type === 'player' ? 1 : 0
            ]);
        }

        const d = JSON.stringify({
            type: 'map',
            x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z),
            yaw: bot.entity.yaw,
            b: blocks,
            e: entities
        });
        broadcastToClients(d);
    } catch (err) { }
}

// Wrap console.log to also send to dashboard
const originalLog = console.log;
console.log = function (...args) {
    originalLog.apply(console, args);
    const message = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
    sendToClients(message);
};

// ============ CONFIG ============
const appConfig = require('./config.json');

const config = {
    host: process.env.BOT_HOST || (appConfig.servers && appConfig.servers[0] ? appConfig.servers[0].host : ''),
    port: process.env.BOT_PORT ? parseInt(process.env.BOT_PORT) : (appConfig.servers && appConfig.servers[0] ? appConfig.servers[0].port : 25565),
    username: process.env.BOT_USERNAME || appConfig.usernames[0] || 'J3r3my12',
    auth: appConfig.auth,
    version: appConfig.version
};

let LEADER_NAME = appConfig.leaderName;
let FOLLOW_TARGET = null;

// NPCs or entities to ignore (won't attack these)
const IGNORE_NAMES = new Set(appConfig.ignoreNames);

// If true, bot will NOT attack other players — only hostile mobs
let PASSIVE_TO_PLAYERS = appConfig.passiveToPlayers;

// Passive mobs - don't attack these
const PASSIVE_MOBS = new Set([
    'salmon', 'cod', 'tropical_fish', 'pufferfish', 'squid', 'glow_squid',
    'cow', 'pig', 'sheep', 'chicken', 'horse', 'donkey', 'mule',
    'rabbit', 'fox', 'cat', 'ocelot', 'parrot', 'wolf', 'bat',
    'turtle', 'dolphin', 'bee', 'axolotl', 'goat', 'frog',
    'villager', 'wandering_trader', 'iron_golem', 'snow_golem',
    'allay', 'strider', 'tadpole', 'camel', 'sniffer', 'armadillo'
]);

const HOSTILE_MOBS = new Set([
    'zombie', 'skeleton', 'spider', 'cave_spider', 'creeper',
    'enderman', 'witch', 'slime', 'magma_cube', 'blaze',
    'ghast', 'wither_skeleton', 'piglin_brute', 'vindicator',
    'evoker', 'ravager', 'pillager', 'drowned', 'husk',
    'stray', 'phantom', 'vex', 'guardian', 'elder_guardian',
    'hoglin', 'zoglin', 'piglin', 'warden', 'silverfish',
    'endermite', 'shulker', 'zombie_villager', 'wither',
    'breeze', 'bogged'
]);

// ============ HELPERS ============
function isHostile(entity) {
    if (!entity || !entity.isValid) return false;
    const name = (entity.name || '').toLowerCase();
    if (PASSIVE_MOBS.has(name)) return false;
    if (HOSTILE_MOBS.has(name)) return true;
    if (entity.type === 'hostile' || entity.type === 'mob') return true;
    return false;
}
// Friendly bots (from launcher) - never attack these
let FRIENDS = new Set(
    (process.env.BOT_FRIENDS || '').split(',').filter(n => n.trim())
);
let ENEMIES = new Set();

const listsFile = path.join(__dirname, 'lists.json');
try {
    if (fs.existsSync(listsFile)) {
        const data = JSON.parse(fs.readFileSync(listsFile, 'utf8'));
        if (data.friends) data.friends.forEach(f => FRIENDS.add(f));
        if (data.enemies) data.enemies.forEach(e => ENEMIES.add(e));
    }
} catch (e) {}

function saveLists() {
    try {
        fs.writeFileSync(listsFile, JSON.stringify({
            friends: Array.from(FRIENDS),
            enemies: Array.from(ENEMIES)
        }, null, 2));
    } catch (e) {}
}

function isLeader(username) {
    if (!username) return false;
    const lower = username.toLowerCase();
    if (LEADER_NAME && lower === LEADER_NAME.toLowerCase()) return true;
    if (FOLLOW_TARGET && lower === FOLLOW_TARGET.toLowerCase()) return true;
    for (const f of FRIENDS) {
        if (f.toLowerCase() === lower) return true;
    }
    return lower.includes('ori') || lower.includes('uri') || lower.includes('shake');
}


function isEnemy(entity, botUsername) {
    if (!entity || !entity.isValid) return false;
    // Skip ignored NPCs - check all name fields
    const eName = entity.username || entity.name || '';
    const displayName = entity.displayName || '';
    if (IGNORE_NAMES.has(eName) || IGNORE_NAMES.has(displayName)) return false;
    // Skip entities with numeric names (bots/NPCs)
    if (/^\d+$/.test(eName) || /^\d+$/.test(displayName)) return false;
    // Skip friendly bots and leaders
    if (entity.type === 'player' && (FRIENDS.has(entity.username) || isLeader(eName) || isLeader(displayName))) return false;
    // Attack explicit enemies immediately
    if (entity.type === 'player' && ENEMIES.has(entity.username)) return true;
    // Only attack hostile mobs
    if (isHostile(entity)) return true;
    // If passive mode — don't attack players at all
    if (PASSIVE_TO_PLAYERS) return false;
    if (entity.type === 'player' &&
        !isLeader(entity.username) &&
        entity.username !== botUsername) return true;
    return false;
}

// ============ BOT ============
function createBot() {
    console.log(`[ראשי] מתחבר ל-${config.host}:${config.port} בתור ${config.username}...`);
    const bot = mineflayer.createBot(config);
    currentBot = bot;

    bot.loadPlugin(pathfinder);
    bot.loadPlugin(pvp);
    bot.loadPlugin(collectBlock);

    let guardTarget = null;
    let lastAction = 0;

    bot.on('health', () => {
        const hData = JSON.stringify({ type: 'health', health: bot.health, food: bot.food });
        broadcastToClients(hData);
    });

    bot.on('entityHurt', (entity) => {
        if (entity === bot.entity) {
            const attacker = bot.nearestEntity(e => e.type === 'player' && e !== bot.entity && !FRIENDS.has(e.username) && !isLeader(e.username));
            if (attacker && bot.entity.position.distanceTo(attacker.position) < 6) {
                if (!ENEMIES.has(attacker.username)) {
                    ENEMIES.add(attacker.username);
                    console.log(`[קרב] הותקפתי! מוסיף את ${attacker.username} לרשימת האויבים ותוקף חזרה!`);
                    const lData = JSON.stringify({ type: 'lists', friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) });
                    broadcastToClients(lData);
                }
                bot.pvp.attack(attacker);
            }
        } else if (entity.type === 'player' && (FRIENDS.has(entity.username) || isLeader(entity.username))) {
            // Friend got hurt! Defend them
            const attacker = bot.nearestEntity(e => 
                e !== entity && e !== bot.entity && 
                (!e.username || (!FRIENDS.has(e.username) && !isLeader(e.username))) && 
                (e.type === 'player' || e.type === 'hostile' || e.type === 'mob') &&
                entity.position.distanceTo(e.position) < 6
            );
            if (attacker) {
                console.log(`[קרב] מגן על החבר ${entity.username}! תוקף את התוקף!`);
                bot.pvp.attack(attacker);
            }
        } else {
            // Someone else got hurt. Did a friend attack them?
            if (entity.type === 'player' && (FRIENDS.has(entity.username) || isLeader(entity.username))) return; // Do not attack friends
            
            const friendNearby = bot.nearestEntity(e => 
                e.type === 'player' && (FRIENDS.has(e.username) || isLeader(e.username)) && e !== bot.entity &&
                entity.position.distanceTo(e.position) < 6
            );
            
            if (friendNearby) {
                console.log(`[קרב] עוזר לחבר ${friendNearby.username} לתקוף!`);
                bot.pvp.attack(entity);
            }
        }
    });

    bot.once('spawn', () => {
        console.log('[ראשי] הבוט נכנס למשחק!');
        console.log(`[ראשי] חיים: ${bot.health}, אוכל: ${bot.food}`);

        // --- הופך למטורף: יוצא אחרי כמה שניות ---
        // setTimeout(() => {
        //     console.log('[ראשי] מתנתק באופן אקראי כדי להתחרפן!');
        //     bot.end();
        // }, Math.random() * 3000 + 500); // מתנתק אחרי חצי שניה עד 3 וחצי שניות


        // Auto ban targets (removed old bot names)

        const defaultMove = new Movements(bot);
        bot.pathfinder.setMovements(defaultMove);

        // Send 2D map data to dashboard every 2 seconds
        setInterval(() => sendMapData(bot), 2000);

        // Equip best gear after spawning
        setTimeout(() => tryEquipGear(), 3000);

        // ---- Equip best gear (non-blocking, fire-and-forget) ----
        function tryEquipGear() {
            console.log('[ציוד] בודק ציוד בתיק...');
            const items = bot.inventory.items();
            console.log(`[ציוד] נמצאו ${items.length} פריטים: ${items.map(i => i.name).join(', ')}`);

            const swords = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'wooden_sword'];
            const armorMap = {
                'head': ['netherite_helmet', 'diamond_helmet', 'iron_helmet'],
                'torso': ['netherite_chestplate', 'diamond_chestplate', 'iron_chestplate'],
                'legs': ['netherite_leggings', 'diamond_leggings', 'iron_leggings'],
                'feet': ['netherite_boots', 'diamond_boots', 'iron_boots']
            };

            // Equip items one at a time with delays to avoid conflicts
            let delay = 0;

            for (const name of swords) {
                const item = items.find(i => i.name === name);
                if (item) {
                    setTimeout(() => {
                        bot.equip(item, 'hand').then(() => {
                            console.log(`[ציוד] ⚔️ צויד עם ${name}!`);
                        }).catch(() => { });
                    }, delay);
                    delay += 500;
                    break;
                }
            }

            for (const [slot, names] of Object.entries(armorMap)) {
                for (const name of names) {
                    const item = items.find(i => i.name === name);
                    if (item) {
                        setTimeout(() => {
                            bot.equip(item, slot).then(() => {
                                console.log(`[ציוד] 🛡️ צויד עם ${name}!`);
                            }).catch(() => { });
                        }, delay);
                        delay += 500;
                        break;
                    }
                }
            }

            const shield = items.find(i => i.name === 'shield');
            if (shield) {
                setTimeout(() => {
                    bot.equip(shield, 'off-hand').then(() => {
                        console.log('[ציוד] 🛡️ צויד עם מגן!');
                    }).catch(() => { });
                }, delay);
            }
        }

        // Re-check gear every 30s
        setInterval(() => tryEquipGear(), 30000);

        // ---- Idle behavior (look around, jump, strafe) ----
        setInterval(() => {
            if (bot.pvp && bot.pvp.target) return;

            const r = Math.random();
            if (r < 0.06) {
                bot.setControlState('jump', true);
                setTimeout(() => bot.setControlState('jump', false), 400);
            } else if (r < 0.15) {
                bot.look(bot.entity.yaw + (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 0.8, false);
            } else if (r < 0.2) {
                const dir = Math.random() < 0.5 ? 'left' : 'right';
                bot.setControlState(dir, true);
                setTimeout(() => bot.setControlState(dir, false), 400);
            }
        }, 2500);

        // ---- Wander when idle ----
        setInterval(() => {
            if (guardTarget || (bot.pvp && bot.pvp.target)) return;

            if (Math.random() < 0.35) {
                const pos = bot.entity.position;
                const tx = pos.x + (Math.random() - 0.5) * 24;
                const tz = pos.z + (Math.random() - 0.5) * 24;
                console.log(`[שוטט] הולך ל-${tx.toFixed(0)}, ${tz.toFixed(0)}`);
                bot.pathfinder.setGoal(new goals.GoalNear(tx, pos.y, tz, 2), true);
            }
        }, 7000);

        // ============ MAIN TICK - runs every second ============
        setInterval(() => {
            try {
                const now = Date.now();
                if (now - lastAction < 800) return;
                lastAction = now;

                // --- Find leader ---
                const leader = bot.nearestEntity(e =>
                    e.type === 'player' &&
                    isLeader(e.username) &&
                    e.isValid
                );

                // --- Update guard target ---
                if (leader) {
                    if (!guardTarget || guardTarget.username !== leader.username) {
                        console.log(`[שמירה] 🛡️ מצאתי מנהיג (${leader.username})! שומר עליו.`);
                    }
                    guardTarget = leader;
                } else if (guardTarget && !guardTarget.isValid) {
                    console.log('[שמירה] המנהיג עזב. חוזר למצב עצמאי.');
                    guardTarget = null;
                }

                // --- GUARD MODE ---
                if (guardTarget && guardTarget.isValid) {
                    const distToLeader = guardTarget.position.distanceTo(bot.entity.position);

                    // Follow if not fighting
                    if (!bot.pvp.target) {
                        if (distToLeader > 30) {
                            bot.chat(`/tp ${bot.username} ${guardTarget.username}`);
                            bot.chat(`/tpa ${guardTarget.username}`);
                        } else if (distToLeader > 6) {
                            bot.pathfinder.setGoal(new goals.GoalFollow(guardTarget, 3), true);
                        } else if (distToLeader <= 4) {
                            bot.pathfinder.setGoal(null);
                            bot.lookAt(guardTarget.position.offset(0, 1.6, 0), false);
                        }
                    }

                    // Find threats near leader
                    const threat = bot.nearestEntity(e =>
                        isEnemy(e, bot.username) &&
                        e.position.distanceTo(guardTarget.position) < 16
                    );

                    if (threat && !bot.pvp.target) {
                        const name = threat.username || threat.name || '???';
                        console.log(`[שמירה] ⚔️ תוקף את "${name}" ליד המנהיג!`);
                        bot.pvp.attack(threat);
                    }
                    return;
                }

                // --- SOLO MODE ---
                const enemy = bot.nearestEntity(e =>
                    isEnemy(e, bot.username) &&
                    e.position.distanceTo(bot.entity.position) < 16
                );

                if (enemy && !bot.pvp.target) {
                    const name = enemy.username || enemy.name || '???';
                    console.log(`[עצמאי] ⚔️ תוקף את "${name}"`);
                    bot.pathfinder.setGoal(null);
                    bot.pvp.attack(enemy);
                }

            } catch (err) {
                // Silently handle errors to keep the bot running
            }
        }, 1000);

        // ---- Combat events ----
        bot.on('stoppedAttacking', () => {
            console.log('[קרב] היעד הושמד או אבד.');
        });

        bot.on('health', () => {
            if (bot.health <= 6) {
                console.log(`[בריאות] ❤️ נמוך: ${bot.health.toFixed(1)}`);
            }
        });

        // ============ CHAT COMMANDS ============
        // Anti-spam: queue messages with delay
        let chatQueue = [];
        let chatBusy = false;
        function safeChat(text) {
            chatQueue.push(text);
            if (!chatBusy) drainChat();
        }
        async function drainChat() {
            chatBusy = true;
            while (chatQueue.length > 0) {
                const msg = chatQueue.shift();
                try { bot.chat(msg); } catch (e) { }
                await new Promise(r => setTimeout(r, 1500));
            }
            chatBusy = false;
        }

        // Debounce to prevent duplicate commands
        let lastCmd = '';
        let lastCmdTime = 0;

        async function handleCommand(username, rawMessage, force = false) {
            let msg = rawMessage.toLowerCase().trim();
            msg = msg.replace(/^\[?me\]\s*/i, '').trim();
            msg = msg.replace(/^>\s*/i, '').trim();
            if (!msg) return;

            // ---- DROP ALL (Allowed for everyone) ----
            if (msg === 'drop all' || msg === 'drop' || msg === 'תזרוק הכל') {
                const items = bot.inventory.items();
                safeChat(`Dropping ${items.length} items...`);
                for (const item of items) {
                    try {
                        await bot.tossStack(item);
                    } catch (e) { }
                }
                safeChat('Done!');
                return;
            }

            if (!force && !isLeader(username)) return;

            // Debounce: ignore same command within 3 seconds
            const now = Date.now();
            if (msg === lastCmd && now - lastCmdTime < 3000) return;
            lastCmd = msg;
            lastCmdTime = now;

            console.log(`[CMD] ${username} -> "${msg}"`);

            // ---- STOP ----
            if (msg === 'stop' || msg === 'עצור') {
                bot.pathfinder.setGoal(null);
                bot.clearControlStates();
                safeChat('עצרתי!');
                return;
            }

            // ---- JUMP ----
            if (msg === 'jump' || msg === 'קפוץ') {
                bot.setControlState('jump', true);
                setTimeout(() => bot.setControlState('jump', false), 1000);
                safeChat('קופץ!');
                return;
            }

            // ---- SLEEP ----
            if (msg === 'sleep' || msg === 'תישן') {
                const bed = bot.findBlock({
                    matching: block => bot.isABed(block),
                    maxDistance: 10
                });
                if (bed) {
                    try {
                        await bot.sleep(bed);
                        safeChat('לילה טוב!');
                    } catch (err) {
                        safeChat(`לא מצליח לישון: ${err.message}`);
                    }
                } else {
                    safeChat('אין מיטה קרובה.');
                }
                return;
            }

            // ---- TP (Teleport) ----
            if (msg === 'come' || msg === 'tp me' || msg === 'tpa' || msg === 'בוא') {
                safeChat(`Teleporting to you, ${username}...`);
                bot.chat(`/tp ${bot.username} ${username}`);
                bot.chat(`/tpa ${username}`);
                return;
            }

            if (msg.startsWith('tp ')) {
                const parts = msg.split(' ');
                // Command: tp <target_player>  (teleports the bot to the target player)
                // Example: tp ofir1235
                if (parts.length >= 2) {
                    const target = parts[1].trim();
                    safeChat(`Teleporting to ${target}...`);
                    bot.chat(`/tp ${bot.username} ${target}`); // Note: Bot needs to be OP on the server for this to work
                }
                return;
            }

            // ---- BAN ----
            if (msg.startsWith('ban ')) {
                const target = msg.slice(4).trim();
                if (target) {
                    safeChat(`Banning ${target}...`);
                    bot.chat(`/ban ${target}`); // Note: Bot needs to be OP on the server for this to work
                }
                return;
            }

            // ---- ATTACK ----
            if (msg === 'attack' || msg === 'kill' || msg === 'תקוף') {
                const enemy = bot.nearestEntity(e =>
                    isEnemy(e, bot.username) &&
                    e.position.distanceTo(bot.entity.position) < 16
                );
                if (enemy) {
                    const name = enemy.username || enemy.name || '???';
                    safeChat(`Attacking ${name}!`);
                    bot.pvp.attack(enemy);
                } else {
                    safeChat('No enemies nearby.');
                }
                return;
            }

            // ---- COLLECT <block> ----
            if (msg.startsWith('collect ') || msg.startsWith('get ') || msg.startsWith('mine ')) {
                const blockName = msg.split(' ').slice(1).join('_');
                const mcData = require('minecraft-data')(bot.version);
                const blockType = mcData.blocksByName[blockName];
                if (!blockType) {
                    safeChat(`I don't know what "${blockName}" is.`);
                    return;
                }

                const block = bot.findBlock({
                    matching: blockType.id,
                    maxDistance: 32
                });

                if (block) {
                    safeChat(`Found ${blockName}! Going to collect it.`);
                    try {
                        await bot.collectBlock.collect(block);
                        safeChat(`Got the ${blockName}!`);
                    } catch (e) {
                        safeChat(`Couldn't collect: ${e.message}`);
                    }
                } else {
                    safeChat(`No ${blockName} nearby.`);
                }
                return;
            }

            // ---- CRAFT <item> ----
            if (msg.startsWith('craft ') || msg.startsWith('make ')) {
                const itemName = msg.split(' ').slice(1).join('_');
                const mcData = require('minecraft-data')(bot.version);
                const item = mcData.itemsByName[itemName];
                if (!item) {
                    safeChat(`I don't know what "${itemName}" is.`);
                    return;
                }

                const craftingTable = bot.findBlock({
                    matching: mcData.blocksByName['crafting_table']?.id,
                    maxDistance: 4
                });

                const recipes = bot.recipesFor(item.id, null, 1, craftingTable);
                if (recipes.length === 0) {
                    safeChat(`Can't craft ${itemName} right now. I need more materials or a crafting table nearby.`);
                    safeChat('Say "gear up" and I\'ll gather wood and make a sword myself!');
                    return;
                }

                try {
                    await bot.craft(recipes[0], 1, craftingTable);
                    safeChat(`Crafted ${itemName}!`);
                    tryEquipGear();
                } catch (e) {
                    safeChat(`Failed to craft: ${e.message}`);
                }
                return;
            }

            // ---- GEAR UP (auto-gather + craft sword) ----
            if (msg === 'gear up' || msg === 'get gear' || msg === 'make sword' || msg === 'הצטייד') {
                safeChat('Starting gear up! Looking for trees...');
                try {
                    const mcData = require('minecraft-data')(bot.version);

                    // Step 1: Find and collect wood logs
                    const logNames = ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log'];
                    let foundLog = null;
                    for (const logName of logNames) {
                        const blockType = mcData.blocksByName[logName];
                        if (!blockType) continue;
                        foundLog = bot.findBlock({ matching: blockType.id, maxDistance: 32 });
                        if (foundLog) break;
                    }

                    if (!foundLog) {
                        safeChat("I can't find any trees nearby! Move me closer to some.");
                        return;
                    }

                    safeChat('Found a tree! Chopping wood...');
                    // Collect 4 logs
                    for (let i = 0; i < 4; i++) {
                        let log = null;
                        for (const logName of logNames) {
                            const blockType = mcData.blocksByName[logName];
                            if (!blockType) continue;
                            log = bot.findBlock({ matching: blockType.id, maxDistance: 32 });
                            if (log) break;
                        }
                        if (!log) break;
                        try {
                            await bot.collectBlock.collect(log);
                        } catch (e) {
                            safeChat(`Trouble collecting: ${e.message}`);
                            break;
                        }
                    }

                    safeChat('Got wood! Crafting planks...');

                    // Step 2: Craft planks from logs
                    const planksItem = mcData.itemsByName['oak_planks'] || mcData.itemsByName['planks'];
                    if (planksItem) {
                        for (let i = 0; i < 4; i++) {
                            const recipes = bot.recipesFor(planksItem.id, null, 1, null);
                            if (recipes.length > 0) {
                                try { await bot.craft(recipes[0], 1, null); } catch (e) { break; }
                            }
                        }
                    }

                    // Step 3: Craft sticks
                    safeChat('Making sticks...');
                    const sticksItem = mcData.itemsByName['stick'];
                    if (sticksItem) {
                        const recipes = bot.recipesFor(sticksItem.id, null, 1, null);
                        if (recipes.length > 0) {
                            try { await bot.craft(recipes[0], 1, null); } catch (e) { }
                        }
                    }

                    // Step 4: Craft a crafting table
                    safeChat('Making crafting table...');
                    const tableItem = mcData.itemsByName['crafting_table'];
                    if (tableItem) {
                        const recipes = bot.recipesFor(tableItem.id, null, 1, null);
                        if (recipes.length > 0) {
                            try { await bot.craft(recipes[0], 1, null); } catch (e) { }
                        }
                    }

                    // Step 5: Place crafting table
                    const tableInv = bot.inventory.items().find(i => i.name === 'crafting_table');
                    if (tableInv) {
                        safeChat('Placing crafting table...');
                        try {
                            await bot.equip(tableInv, 'hand');
                            const refBlock = bot.blockAt(bot.entity.position.offset(0, -1, 0));
                            if (refBlock) {
                                await bot.placeBlock(refBlock, { x: 0, y: 1, z: 0 });
                            }
                        } catch (e) { }
                    }

                    // Step 6: Craft wooden sword
                    await new Promise(r => setTimeout(r, 500));
                    const swordItem = mcData.itemsByName['wooden_sword'];
                    const tablePlaced = bot.findBlock({
                        matching: mcData.blocksByName['crafting_table']?.id,
                        maxDistance: 4
                    });

                    if (swordItem) {
                        const recipes = bot.recipesFor(swordItem.id, null, 1, tablePlaced);
                        if (recipes.length > 0) {
                            try {
                                await bot.craft(recipes[0], 1, tablePlaced);
                                safeChat('⚔️ Crafted a wooden sword!');
                            } catch (e) {
                                safeChat(`Couldn't craft sword: ${e.message}`);
                            }
                        } else {
                            safeChat("Couldn't find sword recipe. I have: " +
                                bot.inventory.items().map(i => `${i.name}x${i.count}`).join(', '));
                        }
                    }

                    tryEquipGear();
                    safeChat('Gear up complete!');

                } catch (e) {
                    safeChat(`Gear up failed: ${e.message}`);
                }
                return;
            }
        }

        // Listen for chat commands (only chat, not whisper to avoid duplicates)
        bot.on('chat', (username, message) => handleCommand(username, message));

        if (process.send) {
            process.on('message', (msg) => {
                if (msg.type === 'command' && currentBot) {
                    if (msg.command.startsWith('/')) {
                        currentBot.chat(msg.command);
                    } else {
                        handleCommand(currentBot.username, msg.command, true);
                    }
                }
                if (msg.type === 'setLeader') {
                    LEADER_NAME = msg.name;
                }
                if (msg.type === 'follow') {
                    FOLLOW_TARGET = msg.name;
                }
                if (msg.type === 'listAction') {
                    if (msg.action === 'addFriend') FRIENDS.add(msg.name);
                    if (msg.action === 'removeFriend') FRIENDS.delete(msg.name);
                    if (msg.action === 'addEnemy') ENEMIES.add(msg.name);
                    if (msg.action === 'removeEnemy') ENEMIES.delete(msg.name);
                    saveLists();
                    broadcastToClients(JSON.stringify({ type: 'lists', friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) }));
                }
                if (msg.type === 'getLists') {
                    broadcastToClients(JSON.stringify({ type: 'lists', friends: Array.from(FRIENDS), enemies: Array.from(ENEMIES) }));
                }
                if (msg.type === 'setPvpMode') {
                    PASSIVE_TO_PLAYERS = !msg.mode;
                }
            });
        }

        // Listen for all messages to catch interactive [VERIFY] prompts
        bot.on('message', (jsonMsg) => {
            const str = jsonMsg.toString();
            const lowerStr = str.toLowerCase();

            // Log message for debugging
            if (lowerStr.includes('[verify]') || lowerStr.includes('verify') || lowerStr.includes('vervy') || lowerStr.includes('verifying')) {
                console.log(`[הודעת מערכת] מצאתי הודעת אימות: ${str}`);

                // Recursive function to search for clickEvent
                function findClickEvent(msg) {
                    if (msg.clickEvent && (msg.clickEvent.action === 'run_command' || msg.clickEvent.action === 'suggest_command')) {
                        return msg.clickEvent.value;
                    }
                    if (msg.extra) {
                        for (const extra of msg.extra) {
                            const result = findClickEvent(extra);
                            if (result) return result;
                        }
                    }
                    if (msg.with) {
                        for (const w of msg.with) {
                            if (typeof w === 'object') {
                                const result = findClickEvent(w);
                                if (result) return result;
                            }
                        }
                    }
                    return null;
                }

                // First try to find a clickable link
                const cmd = findClickEvent(jsonMsg);
                if (cmd) {
                    console.log(`[אימות] מבצע אימות אוטומטי ע"י לחיצה: ${cmd}`);
                    setTimeout(() => {
                        bot.chat(cmd);
                    }, 500); // Small delay to look human
                } else {
                    // Try to parse out the command manually if there's no click event
                    // Looks for patterns like "/verify XXXXX"
                    const match = str.match(/\/verify\s[a-zA-Z0-9]+/i);
                    if (match) {
                        console.log(`[אימות] מצאתי פקודה בטקסט: ${match[0]}`);
                        setTimeout(() => {
                            bot.chat(match[0]);
                        }, 500);
                    }
                }
            }
        });

    });

    // ---- Connection events ----
    bot.on('login', () => console.log('[ראשי] התחברתי!'));
    bot.on('kicked', (reason) => console.log(`[ראשי] נזרקתי מהשרת: ${JSON.stringify(reason)}`));
    bot.on('error', (err) => {
        console.log(`[ראשי] שגיאה פנימית בבוט: ${err.message}`);
        // לא זורקים שגיאה כדי לא להקריס את התהליך (process), פשוט נתחבר מחדש ב-end
    });
    bot.on('end', () => {
        console.log('[ראשי] התנתקתי / לא הצלחתי להתחבר. מנסה להתחבר מחדש מיד...');
        // מנסה להתחבר מחדש באופן מיידי
        setTimeout(createBot, 200);
    });
}

startDashboard();
createBot();

const { fork } = require('child_process');
const path = require('path');

// ============ CONFIGURATION ============
// Option 1 (string): All bots get this name + number: 'dream' → dream1, dream2, dream3
// Option 2 (array): Each bot gets its own name. If not enough names, last one gets numbers.
const BOT_NAMES = ["haravNissim", "HamoraLea", "ItzikLeGeula"]
// Example array: const BOT_NAMES = ['dream', 'ofir', 'Ninja'];

const count = parseInt(process.argv[2]) || 1;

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
    for (let i = 0; i < count; i++) {
        const username = usernames[i];
        console.log(`  [Launcher] Starting bot #${i + 1}: ${username}`);

        const child = fork(path.join(__dirname, 'index.js'), [], {
            env: {
                ...process.env,
                BOT_USERNAME: username,
                BOT_FRIENDS: allNames
            },
            execArgv: ['--max-old-space-size=512'],
            stdio: ['pipe', 'pipe', 'pipe', 'ipc']
        });

        child.stdout.on('data', (data) => {
            const lines = data.toString().split('\n').filter(l => l.trim());
            lines.forEach(line => console.log(`[${username}] ${line}`));
        });

        child.stderr.on('data', (data) => {
            const lines = data.toString().split('\n').filter(l => l.trim());
            lines.forEach(line => {
                if (line.includes('DeprecationWarning')) return;
                if (line.includes('trace-deprecation')) return;
                if (line.includes('physicTick')) return;
                console.error(`[${username}] ${line}`);
            });
        });

        child.on('exit', (code) => {
            console.log(`[${username}] Process exited with code ${code}`);
        });

        children.push(child);

        // 5 second gap between launches to avoid throttling
        if (i < count - 1) {
            await new Promise(r => setTimeout(r, 5000));
        }
    }

    console.log(`\n✅ All ${count} bots launched! Press Ctrl+C to stop all.\n`);
}

process.on('SIGINT', () => {
    console.log('\n[Launcher] Shutting down all bots...');
    children.forEach(child => child.kill());
    setTimeout(() => process.exit(), 500);
});

launch();

const mineflayer = require('mineflayer');
const appConfig = require('./config.json');

console.log('מתחבר לשרת כ-beeri12345z...');

const bot = mineflayer.createBot({
    host: appConfig.servers && appConfig.servers[0] ? appConfig.servers[0].host : '',
    port: appConfig.servers && appConfig.servers[0] ? appConfig.servers[0].port : 25565,
    username: 'beeri12345z',
    version: appConfig.version,
    auth: appConfig.auth
});

bot.on('spawn', () => {
    console.log('התחברתי בהצלחה! מפעיל פקודות במידת הצורך...');

    // במידה ויש צורך באימות (VERIFY) גם בסקריפט הזה
    bot.on('message', (jsonMsg) => {
        const str = jsonMsg.toString();
        if (str.includes('[VERIFY]') || str.toLowerCase().includes('verify')) {
            function findClickEvent(msg) {
                if (msg.clickEvent && msg.clickEvent.action === 'run_command') return msg.clickEvent.value;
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
            const cmd = findClickEvent(jsonMsg);
            if (cmd) setTimeout(() => bot.chat(cmd), 500);
        }
    });

    setTimeout(() => {
        // Removed old bot ban commands
        console.log('פעולות סוימו! יוצא...');
        setTimeout(() => process.exit(0), 1000); // מחכה שניה ויוצא
    }, 2000);
});

bot.on('kicked', (reason) => {
    console.log('נזרקתי מהשרת (כנראה הבוט הרגיל התחבר):', reason);
    process.exit(1);
});

bot.on('error', (err) => {
    console.log('שגיאה:', err);
    process.exit(1);
});

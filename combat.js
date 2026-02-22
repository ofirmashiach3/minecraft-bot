const { goals } = require('mineflayer-pathfinder');

class Combat {
    constructor(bot, humanizer) {
        this.bot = bot;
        this.humanizer = humanizer;

        // Configuration
        this.minViewDistance = 16;
        this.maxViewDistance = 32;
        this.retreatHealth = 8; // 4 hearts
        this.lastScanTime = 0;
        this.protectedPlayerName = 'ofir1235';
        this.guardTarget = null;
        this.isProcessing = false;
        this.currentGoal = null;

        this.initCombatLoop();
    }

    initCombatLoop() {
        this.bot.on('physicsTick', async () => {
            if (!this.bot.pvp || this.isProcessing) return;
            this.isProcessing = true;

            try {
                // 1. Scan for potential targets or protected player
                const now = Date.now();
                if (!this.bot.pvp.target && !this.guardTarget) {
                    if (now - this.lastScanTime > 1000) {
                        this.lastScanTime = now;
                        const target = this.findTarget();

                        if (target) {
                            if (target.username === this.protectedPlayerName) {
                                console.log(`[Combat] My leader ${target.username} spotted! Guarding them.`);
                                this.guardTarget = target;
                                this.humanizer.stopWandering();
                            } else {
                                console.log(`[Combat] Potential enemy spotted: ${target.username || target.name}`);
                                this.humanizer.stopWandering();
                                await this.humanizer.lookAt(target.position);
                                this.bot.pvp.attack(target);
                            }
                        }
                    }
                } else if (this.guardTarget) {
                    await this.manageGuarding();
                } else {
                    await this.manageCombat();
                }
            } catch (err) {
                console.error("[Combat Loop Error]", err);
            } finally {
                this.isProcessing = false;
            }
        });

        // 3. Handle accuracy (miss chance)
        this.bot.on('pvp_attack', (target) => {
            if (this.humanizer.shouldMiss()) {
                console.log("[Combat] Simulated miss!");
                // Note: mineflayer-pvp handles the attack, 
                // but we can "cancel" or jitter the look-away to effectively miss.
                // In a real scenario, we might override the attack command,
                // but for a simple "12-year-old" feel, jittering the head works best.
                this.humanizer.targetYaw += (Math.random() - 0.5) * 0.5;
                this.humanizer.targetPitch += (Math.random() - 0.5) * 0.5;
            }
        });
    }

    findTarget() {
        const range = Math.floor(Math.random() * (this.maxViewDistance - this.minViewDistance)) + this.minViewDistance;
        const filter = (e) => e.type === 'player' && e.position.distanceTo(this.bot.entity.position) < range && e.isValid;
        return this.bot.nearestEntity(filter);
    }

    async manageCombat() {
        const target = this.bot.pvp.target;
        if (!target) return;

        // Health Management - Ensure health is valid and actually low
        if (this.bot.health !== undefined && this.bot.health > 0 && this.bot.health < this.retreatHealth) {
            console.log(`[Combat] Low health (${this.bot.health})! Retreating.`);
            this.bot.pvp.stop();
            await this.disengageAndEat();
            return;
        }

        // Distance Check
        const dist = target.position.distanceTo(this.bot.entity.position);
        if (dist > this.maxViewDistance) {
            console.log("[Combat] Target too far, losing interest.");
            this.bot.pvp.stop();
        }
    }

    async manageGuarding() {
        if (!this.guardTarget || !this.guardTarget.isValid) {
            console.log("[Combat] Guard target lost.");
            this.guardTarget = null;
            this.bot.pathfinder.setGoal(null);
            this.currentGoal = null;
            return;
        }

        const dist = this.guardTarget.position.distanceTo(this.bot.entity.position);

        // Movement Logic
        if (dist > 6) {
            if (this.currentGoal !== 'follow') {
                const goal = new goals.GoalFollow(this.guardTarget, 3);
                this.bot.pathfinder.setGoal(goal);
                this.currentGoal = 'follow';
                console.log("[Combat] Following leader...");
            }
        } else if (dist < 4) {
            if (this.currentGoal !== null) {
                this.bot.pathfinder.setGoal(null);
                this.currentGoal = null;
            }
            // Look at them smoothly if standing still
            this.humanizer.lookAt(this.guardTarget.position);
        }
    }

    async disengageAndEat() {
        // Simple retreat by running away from the target
        const target = this.bot.pvp.target;
        if (target) {
            const yaw = Math.atan2(this.bot.entity.position.x - target.position.x, this.bot.entity.position.z - target.position.z);
            this.humanizer.targetYaw = yaw;
            this.bot.setControlState('forward', true);
            this.bot.setControlState('sprint', true);
            await this.humanizer.delay();

            // Try to find food and eat
            const food = this.bot.inventory.items().find(item => item.name.includes('apple') || item.name.includes('beef') || item.name.includes('bread'));
            if (food) {
                await this.bot.equip(food, 'hand');
                this.bot.activateItem();
                await new Promise(r => setTimeout(r, 1600)); // Time to eat
            }

            this.bot.setControlState('forward', false);
            this.bot.setControlState('sprint', false);
        }
    }
}

module.exports = Combat;

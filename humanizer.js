/**
 * humanizer.js
 * Implements human-like behavior for the bot.
 */

const { Vec3 } = require('vec3');
const { goals } = require('mineflayer-pathfinder');

class Humanizer {
    constructor(bot) {
        this.bot = bot;
        this.targetYaw = bot.entity.yaw;
        this.targetPitch = bot.entity.pitch;

        // Configuration
        this.lerpSpeed = 0.15; // Speed of camera rotation
        this.reactionDelayRange = [200, 400];
        this.inaccuracyChance = 0.20; // 20% chance to miss
        this.isWandering = false;

        // Start the loops
        this.initLookLoop();
        this.initErraticMovement();
        this.initWanderLoop();
    }

    /**
     * Smoothly rotates the head towards the target using Linear Interpolation.
     */
    initLookLoop() {
        setInterval(() => {
            // Smoothly interpolate yaw and pitch
            const deltaYaw = this.normalizeAngle(this.targetYaw - this.bot.entity.yaw);
            const deltaPitch = this.targetPitch - this.bot.entity.pitch;

            if (Math.abs(deltaYaw) > 0.01 || Math.abs(deltaPitch) > 0.01) {
                // Add a bit of "noise" to simulate hand jitter
                const jitter = (Math.random() - 0.5) * 0.02;

                this.bot.entity.yaw += deltaYaw * this.lerpSpeed + jitter;
                this.bot.entity.pitch += deltaPitch * this.lerpSpeed + jitter;

                // Keep yaw within -PI to PI
                this.bot.entity.yaw = this.normalizeAngle(this.bot.entity.yaw);
            }
        }, 50);
    }

    /**
     * Sets the target look position with a randomized reaction delay.
     */
    async lookAt(position) {
        await this.delay();
        const entityPos = this.bot.entity.position.offset(0, this.bot.entity.eyeHeight, 0);
        const dx = position.x - entityPos.x;
        const dy = position.y - entityPos.y;
        const dz = position.z - entityPos.z;
        const distance = Math.sqrt(dx * dx + dz * dz);

        this.targetYaw = Math.atan2(-dx, -dz);
        this.targetPitch = Math.atan2(dy, distance);
    }

    /**
     * Randomized delay to simulate "brain lag" or ping.
     */
    async delay() {
        const ms = Math.floor(Math.random() * (this.reactionDelayRange[1] - this.reactionDelayRange[0])) + this.reactionDelayRange[0];
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Randomized chance to "miss" a swing or perform an action incorrectly.
     */
    shouldMiss() {
        return Math.random() < this.inaccuracyChance;
    }

    /**
     * Erratic movement behavior (jumping, strafing, looking around).
     */
    initErraticMovement() {
        setInterval(() => {
            if (this.bot.pvp && this.bot.pvp.target) return; // Don't do random stuff during combat

            const rand = Math.random();
            if (rand < 0.05) {
                // Randomly jump
                this.bot.setControlState('jump', true);
                setTimeout(() => this.bot.setControlState('jump', false), 500);
            } else if (rand < 0.15) {
                // Randomly look around
                const yawNoise = (Math.random() - 0.5) * 2;
                const pitchNoise = (Math.random() - 0.5) * 1;
                this.targetYaw += yawNoise;
                this.targetPitch = pitchNoise;
            } else if (rand < 0.2) {
                // Occasional side-step
                const dir = Math.random() < 0.5 ? 'left' : 'right';
                this.bot.setControlState(dir, true);
                setTimeout(() => this.bot.setControlState(dir, false), 400);
            }
        }, 2000);
    }

    /**
     * Autonomous wandering behavior.
     */
    initWanderLoop() {
        setInterval(async () => {
            // Only wander if not in combat and not already wandering
            if ((this.bot.pvp && this.bot.pvp.target) || this.isWandering) return;

            // 30% chance to start a wander to a new location
            if (Math.random() < 0.3) {
                this.startWandering();
            }
        }, 5000);
    }

    async startWandering() {
        this.isWandering = true;
        const pos = this.bot.entity.position;

        // Pick a random spot within 10 blocks
        const targetPos = pos.offset(
            (Math.random() - 0.5) * 20,
            0,
            (Math.random() - 0.5) * 20
        );

        console.log(`[Humanizer] Decided to wander to ${targetPos.x.toFixed(0)}, ${targetPos.z.toFixed(0)}`);

        try {
            const goal = new goals.GoalNear(targetPos.x, targetPos.y, targetPos.z, 1);
            await this.bot.pathfinder.goto(goal);
        } catch (err) {
            // Goal might be unreachable, that's fine for a human-like bot
        } finally {
            this.isWandering = false;
        }
    }

    stopWandering() {
        if (this.isWandering) {
            this.bot.pathfinder.stop();
            this.isWandering = false;
        }
    }

    normalizeAngle(angle) {
        while (angle < -Math.PI) angle += Math.PI * 2;
        while (angle > Math.PI) angle -= Math.PI * 2;
        return angle;
    }
}

module.exports = Humanizer;

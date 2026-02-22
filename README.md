# Human-Like Minecraft Bot

A sophisticated Minecraft bot built with `mineflayer` that simulates the behavior of an average human player to avoid detection.

## Features

### 🧠 Humanizer Module
- **Smooth Camera (Lerp):** Gradually rotates the head towards targets with minor randomized jitter, mimicking human mouse movement.
- **Reaction Time Delay:** Introduces a 200ms-400ms delay before reacting to events like spotting an enemy.
- **Erratic Movement:** Random jumps, side-stepping, and idle head movements to prevent "robotic" standing or straight walking paths.
- **Intentional Inaccuracy:** A 15-25% chance to miss a swing during combat, even when the target is in range.

### ⚔️ Combat Logic
- **Realistic Range:** Only targets entities within 16-32 blocks.
- **Survival Instincts:** Disengages and attempts to eat food if health drops below 4 hearts (8 HP).
- **PvP Focused:** Uses `mineflayer-pvp` for robust combat mechanics.

## Setup & Installation

### 1. Install Node.js
Ensure you have Node.js (v18 or higher) installed on your system.

### 2. Install Dependencies
Navigate to the project directory and run:
```bash
npm install
```

### 3. Configuration
Edit `index.js` to set your server details:
```javascript
const config = {
    host: 'LbTn.aternos.me',      // Server IP
    port: 25565,            // Server Port
    username: 'ofir' // Bot's Name
};
```

### 4. Run the Bot
```bash
npm start
```

## How the "Humanizer" works
The bot avoids the common pitfalls of AI bots (instant snapping and perfect movement) by using **Linear Interpolation (Lerp)** for all rotations and **Randomized State Machines** for movement. Every action is filtered through a "reaction delay" timer to simulate human processing time.

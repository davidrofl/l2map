'use strict';

require('dotenv').config();

const express = require('express');
const { WebSocketServer } = require('ws');
const { createServer } = require('http');
const mysql = require('mysql2/promise');
const path = require('path');

const parseIntEnv = (value, defaultValue) => {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? defaultValue : parsed;
};

const CONFIG = Object.freeze({
    server: {
        port: parseIntEnv(process.env.PORT, 3001),
        updateInterval: parseIntEnv(process.env.UPDATE_INTERVAL, 2000),
    },
    database: {
        host: process.env.DB_HOST || 'localhost',
        port: parseIntEnv(process.env.DB_PORT, 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'l2jdb',
        waitForConnections: true,
        connectionLimit: 5,
        queueLimit: 0,
    },
    map: {
        minX: parseIntEnv(process.env.MAP_MIN_X, -327680),
        maxX: parseIntEnv(process.env.MAP_MAX_X, 229376),
        minY: parseIntEnv(process.env.MAP_MIN_Y, -262144),
        maxY: parseIntEnv(process.env.MAP_MAX_Y, 294912),
    },
});

const QUERY_ONLINE_PLAYERS = `
    SELECT char_name AS name, x, y, z, level, clanid
    FROM characters WHERE online = 1
`;

class Database {
    #pool = null;
    #isConnected = false;

    get isConnected() {
        return this.#isConnected;
    }

    async connect() {
        try {
            this.#pool = mysql.createPool(CONFIG.database);
            const connection = await this.#pool.getConnection();
            connection.release();
            this.#isConnected = true;
            console.log(`✓ Database connected: ${CONFIG.database.database}`);
            return true;
        } catch (error) {
            console.error('✗ Database connection failed:', error.message);
            this.#isConnected = false;
            return false;
        }
    }

    async query(sql, params = []) {
        if (!this.#pool || !this.#isConnected) return [];

        try {
            const [rows] = await this.#pool.execute(sql, params);
            return rows;
        } catch (error) {
            console.error('Query error:', error.message);
            if (error.code === 'PROTOCOL_CONNECTION_LOST' || error.code === 'ECONNREFUSED') {
                this.#isConnected = false;
                setTimeout(() => this.connect(), 5000);
            }
            return [];
        }
    }

    async getOnlinePlayers() {
        return this.query(QUERY_ONLINE_PLAYERS);
    }

    async close() {
        if (this.#pool) {
            await this.#pool.end();
            this.#pool = null;
            this.#isConnected = false;
        }
    }
}

class WebSocketManager {
    #clients = new Set();
    #wss;

    constructor(server) {
        this.#wss = new WebSocketServer({ server });
        this.#wss.on('connection', (ws) => {
            this.#clients.add(ws);
            console.log(`Client connected (${this.#clients.size} total)`);

            ws.on('close', () => {
                this.#clients.delete(ws);
                console.log(`Client disconnected (${this.#clients.size} total)`);
            });

            ws.on('error', (error) => {
                console.error('WebSocket error:', error.message);
                this.#clients.delete(ws);
            });

            this.onConnection?.(ws);
        });
    }

    broadcast(type, data) {
        if (this.#clients.size === 0) return;
        const message = JSON.stringify({ type, data });
        for (const client of this.#clients) {
            if (client.readyState === 1) client.send(message);
        }
    }

    send(client, type, data) {
        if (client.readyState === 1) {
            client.send(JSON.stringify({ type, data }));
        }
    }

    onConnection = null;
}

class L2LiveMapServer {
    #app;
    #server;
    #db;
    #wsManager;
    #lastPlayers = [];
    #updateTimer = null;

    constructor() {
        this.#app = express();
        this.#server = createServer(this.#app);
        this.#db = new Database();
        this.#wsManager = new WebSocketManager(this.#server);
    }

    async start() {
        console.log('L2 Live Map Server');
        console.log('==================');

        const dbConnected = await this.#db.connect();
        if (!dbConnected) {
            console.log('⚠ Running without database connection');
        }

        this.#app.use(express.static(path.join(__dirname, 'public')));

        this.#wsManager.onConnection = (ws) => {
            this.#wsManager.send(ws, 'config', CONFIG.map);
            this.#wsManager.send(ws, 'players', this.#lastPlayers);
        };

        this.#updateTimer = setInterval(async () => {
            this.#lastPlayers = await this.#db.getOnlinePlayers();
            this.#wsManager.broadcast('players', this.#lastPlayers);
        }, CONFIG.server.updateInterval);

        return new Promise((resolve) => {
            this.#server.listen(CONFIG.server.port, () => {
                console.log(`✓ Server: http://localhost:${CONFIG.server.port}`);
                console.log(`  Update interval: ${CONFIG.server.updateInterval}ms`);
                resolve();
            });
        });
    }

    stop() {
        if (this.#updateTimer) clearInterval(this.#updateTimer);
    }
}

const server = new L2LiveMapServer();

process.on('SIGINT', () => {
    console.log('\nShutting down...');
    process.exit(0);
});

process.on('SIGTERM', () => {
    process.exit(0);
});

server.start().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
});

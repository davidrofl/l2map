'use strict';

const CONFIG = Object.freeze({
    ZOOM: { MIN: 0.2, MAX: 4, DEFAULT: 0.5, STEP: 1.5, WHEEL_IN: 1.18, WHEEL_OUT: 0.85 },
    MAP: { MARGIN: 100, IMAGE_PATH: '/map.jpg' },
    WEBSOCKET: { RECONNECT_DELAY: 3000 },
    PLAYER: { HIT_RADIUS: 12, SIZE: 5, SIZE_ACTIVE: 7 },
    COLORS: {
        BG: '#0a0a0a',
        MARKER: {
            DEFAULT: '#22c55e', HOVER: '#86efac', SELECTED: '#4ade80',
            BORDER: '#15803d', BORDER_HOVER: '#22c55e', BORDER_SELECTED: '#16a34a',
            CENTER: '#15803d', CENTER_ACTIVE: '#16a34a',
            GLOW: 'rgba(34, 197, 94, 0.3)', GLOW_HOVER: 'rgba(74, 222, 128, 0.4)', GLOW_SELECTED: 'rgba(34, 197, 94, 0.5)'
        },
        TOOLTIP: {
            BG: 'rgba(15, 23, 42, 0.95)', SHADOW: 'rgba(0, 0, 0, 0.3)',
            ACCENT: '#22c55e', TEXT: '#f1f5f9', TEXT_DIM: '#94a3b8'
        }
    }
});

function createStore(initial) {
    let state = initial;
    const listeners = new Set();
    return {
        get: () => state,
        set: (fn) => { state = typeof fn === 'function' ? fn(state) : fn; listeners.forEach(l => l(state)); },
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }
    };
}

const store = createStore({
    players: [], mapConfig: null, selectedPlayer: null, hoveredPlayer: null,
    searchFilter: '', zoom: CONFIG.ZOOM.DEFAULT, pan: { x: 0, y: 0 },
    isDragging: false, dragStart: { x: 0, y: 0 }, isConnected: false
});

const dom = {
    canvas: null, ctx: null, mapContainer: null, statusDot: null, statusText: null,
    onlineCount: null, updateTime: null, playerCount: null, playerList: null, searchInput: null, mapInfo: null
};

const $ = id => document.getElementById(id);
let mapImage = null;

function initDOM() {
    dom.canvas = $('mapCanvas');
    dom.ctx = dom.canvas?.getContext('2d');
    dom.mapContainer = $('mapContainer');
    dom.statusDot = $('statusDot');
    dom.statusText = $('statusText');
    dom.onlineCount = $('onlineCount');
    dom.updateTime = $('updateTime');
    dom.playerCount = $('playerCount');
    dom.playerList = $('playerList');
    dom.searchInput = $('searchInput');
    dom.mapInfo = $('mapInfo');
}

function loadMapImage() {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Failed to load map'));
        img.src = CONFIG.MAP.IMAGE_PATH;
    });
}

function gameToMap(gameX, gameY) {
    const { mapConfig } = store.get();
    if (!mapConfig || !mapImage?.width) return { x: 0, y: 0 };
    const { minX, maxX, minY, maxY } = mapConfig;
    return {
        x: ((gameX - minX) / (maxX - minX)) * mapImage.width,
        y: (1 - (gameY - minY) / (maxY - minY)) * mapImage.height
    };
}

function screenToImage(screenX, screenY) {
    const { zoom, pan } = store.get();
    return { x: (screenX - pan.x) / zoom, y: (screenY - pan.y) / zoom };
}

function clampPan() {
    if (!mapImage?.width || !dom.canvas) return;
    const { zoom, pan } = store.get();
    const { width: cw, height: ch } = dom.canvas;
    const mw = mapImage.width * zoom, mh = mapImage.height * zoom;
    const m = CONFIG.MAP.MARGIN;

    let nx = pan.x, ny = pan.y;
    if (mw < cw) nx = (cw - mw) / 2;
    else nx = Math.max(Math.min(0, cw - mw - m), Math.min(Math.max(0, m), pan.x));
    if (mh < ch) ny = (ch - mh) / 2;
    else ny = Math.max(Math.min(0, ch - mh - m), Math.min(Math.max(0, m), pan.y));

    if (nx !== pan.x || ny !== pan.y) store.set(s => ({ ...s, pan: { x: nx, y: ny } }));
}

function applyZoom(factor, cx, cy) {
    const { zoom, pan } = store.get();
    cx = cx ?? dom.canvas.width / 2;
    cy = cy ?? dom.canvas.height / 2;
    const img = screenToImage(cx, cy);
    const newZoom = Math.max(CONFIG.ZOOM.MIN, Math.min(CONFIG.ZOOM.MAX, zoom * factor));
    store.set(s => ({ ...s, zoom: newZoom, pan: { x: cx - img.x * newZoom, y: cy - img.y * newZoom } }));
    clampPan();
}

function centerOn(mapX, mapY) {
    const { zoom } = store.get();
    store.set(s => ({ ...s, pan: { x: dom.canvas.width / 2 - mapX * zoom, y: dom.canvas.height / 2 - mapY * zoom } }));
    clampPan();
}

function findPlayerAt(imgX, imgY) {
    const { players, zoom } = store.get();
    const r = CONFIG.PLAYER.HIT_RADIUS / zoom;
    for (const p of players) {
        const pos = gameToMap(p.x, p.y);
        if (Math.hypot(imgX - pos.x, imgY - pos.y) < r) return p;
    }
    return null;
}

function drawMarker(ctx, player, selected, hovered) {
    const pos = gameToMap(player.x, player.y);
    const active = selected || hovered;
    const size = active ? CONFIG.PLAYER.SIZE_ACTIVE : CONFIG.PLAYER.SIZE;
    const c = CONFIG.COLORS.MARKER;

    const glowColor = selected ? c.GLOW_SELECTED : hovered ? c.GLOW_HOVER : c.GLOW;
    const glow = ctx.createRadialGradient(pos.x, pos.y, size * 0.5, pos.x, pos.y, size * 2.5);
    glow.addColorStop(0, glowColor);
    glow.addColorStop(1, 'rgba(34, 197, 94, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, size * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = selected ? c.SELECTED : hovered ? c.HOVER : c.DEFAULT;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, size, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = selected ? c.BORDER_SELECTED : hovered ? c.BORDER_HOVER : c.BORDER;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = active ? c.CENTER_ACTIVE : c.CENTER;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, size * 0.35, 0, Math.PI * 2);
    ctx.fill();

    if (active) drawTooltip(ctx, player, pos, size);
}

function drawTooltip(ctx, player, pos, markerSize) {
    const c = CONFIG.COLORS.TOOLTIP;
    const name = player.name, level = `Level ${player.level}`;

    ctx.font = '600 11px -apple-system, sans-serif';
    const nw = ctx.measureText(name).width;
    ctx.font = '10px -apple-system, sans-serif';
    const lw = ctx.measureText(level).width;

    const pad = 20, w = Math.max(nw, lw) + pad, h = 38;
    const x = pos.x - w / 2, y = pos.y - markerSize - h - 10, r = 8;

    ctx.fillStyle = c.SHADOW;
    ctx.beginPath(); ctx.roundRect(x + 2, y + 2, w, h, r); ctx.fill();

    ctx.fillStyle = c.BG;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();

    ctx.fillStyle = c.ACCENT;
    ctx.beginPath(); ctx.roundRect(x, y, 3, h, [r, 0, 0, r]); ctx.fill();

    ctx.fillStyle = c.BG;
    ctx.beginPath();
    ctx.moveTo(pos.x - 5, y + h); ctx.lineTo(pos.x, y + h + 5); ctx.lineTo(pos.x + 5, y + h);
    ctx.closePath(); ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = c.TEXT;
    ctx.font = '600 11px -apple-system, sans-serif';
    ctx.fillText(name, pos.x, y + 15);
    ctx.fillStyle = c.TEXT_DIM;
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillText(level, pos.x, y + 29);
}

function render() {
    const ctx = dom.ctx;
    if (!ctx || !mapImage?.complete) return;

    const { players, selectedPlayer, hoveredPlayer, zoom, pan } = store.get();
    const { width, height } = dom.canvas;

    ctx.fillStyle = CONFIG.COLORS.BG;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(pan.x, pan.y);
    ctx.scale(zoom, zoom);
    ctx.drawImage(mapImage, 0, 0);

    const active = [];
    for (const p of players) {
        const sel = selectedPlayer === p.name;
        const hov = hoveredPlayer?.name === p.name;
        if (sel || hov) active.push({ p, sel, hov });
        else drawMarker(ctx, p, false, false);
    }
    for (const { p, sel, hov } of active) drawMarker(ctx, p, sel, hov);

    ctx.restore();

    if (dom.mapInfo) dom.mapInfo.textContent = `Zoom: ${(zoom * 100).toFixed(0)}% | Players: ${players.length}`;
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function updatePlayerList() {
    const { players, selectedPlayer, searchFilter } = store.get();
    const filtered = searchFilter ? players.filter(p => p.name.toLowerCase().includes(searchFilter)) : players;

    if (dom.playerCount) dom.playerCount.textContent = filtered.length;
    if (dom.playerList) {
        dom.playerList.innerHTML = filtered.map(p => {
            const sel = selectedPlayer === p.name;
            const safe = escapeHtml(p.name);
            return `<div class="player-item ${sel ? 'selected' : ''}" data-player="${safe}">
                <span class="player-dot"></span>
                <div class="player-info"><div class="player-name">${safe}</div><div class="player-level">Level ${p.level}</div></div>
                <div class="player-coords">${Math.round(p.x)}, ${Math.round(p.y)}</div>
            </div>`;
        }).join('');
    }
}

function onMouseDown(e) {
    const { pan } = store.get();
    store.set(s => ({ ...s, isDragging: true, dragStart: { x: e.clientX - pan.x, y: e.clientY - pan.y } }));
    dom.canvas.style.cursor = 'grabbing';
}

function onMouseMove(e) {
    const { isDragging, dragStart } = store.get();
    if (!isDragging) return;
    store.set(s => ({ ...s, pan: { x: e.clientX - dragStart.x, y: e.clientY - dragStart.y } }));
    clampPan();
    render();
}

function onMouseUp() {
    const { isDragging, hoveredPlayer } = store.get();
    if (!isDragging) return;
    store.set(s => ({ ...s, isDragging: false }));
    dom.canvas.style.cursor = hoveredPlayer ? 'default' : 'grab';
}

function onCanvasHover(e) {
    const { isDragging } = store.get();
    if (isDragging) return;
    const rect = dom.canvas.getBoundingClientRect();
    const img = screenToImage(e.clientX - rect.left, e.clientY - rect.top);
    const player = findPlayerAt(img.x, img.y);
    const { hoveredPlayer } = store.get();
    if (player !== hoveredPlayer) {
        store.set(s => ({ ...s, hoveredPlayer: player }));
        dom.canvas.style.cursor = player ? 'default' : 'grab';
        render();
    }
}

function onCanvasLeave() {
    if (store.get().hoveredPlayer) {
        store.set(s => ({ ...s, hoveredPlayer: null }));
        render();
    }
}

function onWheel(e) {
    e.preventDefault();
    const rect = dom.canvas.getBoundingClientRect();
    applyZoom(e.deltaY > 0 ? CONFIG.ZOOM.WHEEL_OUT : CONFIG.ZOOM.WHEEL_IN, e.clientX - rect.left, e.clientY - rect.top);
    render();
}

function onSearch(e) {
    store.set(s => ({ ...s, searchFilter: e.target.value.toLowerCase() }));
    updatePlayerList();
}

function onPlayerClick(e) {
    const item = e.target.closest('.player-item');
    if (item) selectPlayer(item.dataset.player);
}

function selectPlayer(name) {
    const { selectedPlayer, players } = store.get();
    const newSel = selectedPlayer === name ? null : name;
    store.set(s => ({ ...s, selectedPlayer: newSel }));
    if (newSel) {
        const p = players.find(x => x.name === name);
        if (p) { const pos = gameToMap(p.x, p.y); centerOn(pos.x, pos.y); }
    }
    updatePlayerList();
    render();
}

function zoomIn() { applyZoom(CONFIG.ZOOM.STEP); render(); }
function zoomOut() { applyZoom(1 / CONFIG.ZOOM.STEP); render(); }

function resetView() {
    if (!mapImage?.width) return;
    const z = CONFIG.ZOOM.DEFAULT;
    store.set(s => ({
        ...s, zoom: z, selectedPlayer: null,
        pan: { x: (dom.canvas.width - mapImage.width * z) / 2, y: (dom.canvas.height - mapImage.height * z) / 2 }
    }));
    updatePlayerList();
    render();
}

window.selectPlayer = selectPlayer;
window.zoomIn = zoomIn;
window.zoomOut = zoomOut;
window.resetView = resetView;

function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}`);

    ws.onopen = () => {
        store.set(s => ({ ...s, isConnected: true }));
        if (dom.statusDot) dom.statusDot.classList.remove('offline');
        if (dom.statusText) dom.statusText.textContent = 'Connected';
    };

    ws.onclose = () => {
        store.set(s => ({ ...s, isConnected: false }));
        if (dom.statusDot) dom.statusDot.classList.add('offline');
        if (dom.statusText) dom.statusText.textContent = 'Disconnected';
        setTimeout(connectWS, CONFIG.WEBSOCKET.RECONNECT_DELAY);
    };

    ws.onerror = (err) => console.error('WS error:', err);

    ws.onmessage = (e) => {
        try {
            const msg = JSON.parse(e.data);
            if (msg.type === 'config') {
                store.set(s => ({ ...s, mapConfig: msg.data }));
            } else if (msg.type === 'players') {
                store.set(s => ({ ...s, players: msg.data }));
                if (dom.onlineCount) dom.onlineCount.textContent = msg.data.length;
                if (dom.updateTime) dom.updateTime.textContent = new Date().toLocaleTimeString();
                updatePlayerList();
                render();
            }
        } catch (err) {
            console.error('WS parse error:', err);
        }
    };
}

function resizeCanvas() {
    if (!dom.canvas || !dom.mapContainer) return;
    dom.canvas.width = dom.mapContainer.clientWidth;
    dom.canvas.height = dom.mapContainer.clientHeight;
    clampPan();
    render();
}

function setupEvents() {
    dom.canvas.addEventListener('mousedown', onMouseDown);
    dom.canvas.addEventListener('mousemove', onCanvasHover);
    dom.canvas.addEventListener('mouseleave', onCanvasLeave);
    dom.canvas.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    dom.searchInput?.addEventListener('input', onSearch);
    dom.playerList?.addEventListener('click', onPlayerClick);
    window.addEventListener('resize', resizeCanvas);
}

async function init() {
    try {
        initDOM();
        if (!dom.canvas || !dom.ctx) throw new Error('Canvas not found');
        setupEvents();
        mapImage = await loadMapImage();
        resizeCanvas();
        store.set(s => ({
            ...s,
            pan: { x: (dom.canvas.width - mapImage.width * s.zoom) / 2, y: (dom.canvas.height - mapImage.height * s.zoom) / 2 }
        }));
        render();
        connectWS();
    } catch (err) {
        console.error('Init error:', err);
        if (dom.mapInfo) dom.mapInfo.textContent = 'Error: Failed to load map';
    }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

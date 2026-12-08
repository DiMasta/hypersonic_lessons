#!/usr/bin/env node
// Converts a CodinGame Hypersonic replay into data/<gameId>.json and registers it
// in data/index.json (the list of replays offered by the page).
//
// Usage: node tools/convert_replay.js replay.json
const fs = require('fs');
const path = require('path');
const { convertReplay } = require('../js/replay.js');

const src = process.argv[2];
if (!src) {
    console.error('Usage: node tools/convert_replay.js replay.json');
    process.exit(1);
}

const dataDir = path.join(__dirname, '..', 'data');
const data = convertReplay(JSON.parse(fs.readFileSync(src, 'utf8')));
fs.writeFileSync(path.join(dataDir, `${data.gameId}.json`), JSON.stringify(data));

const indexFile = path.join(dataDir, 'index.json');
const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];
const entry = { id: String(data.gameId), title: `${data.names.join(' vs ')} (${data.gameId})` };
const pos = index.findIndex((e) => e.id === entry.id);
if (pos >= 0) index[pos] = entry; else index.push(entry);
fs.writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n');

console.log(`data/${data.gameId}.json: ${data.turns.length} turns, players: ${data.names.join(', ')}`);

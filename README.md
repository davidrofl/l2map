# L2 Live Map v1.0

Real-time map for L2J server admins. Shows online players on the world map.

Author: Davidrofl

![Preview](preview.png)

## Requirements

- Node.js 18+
- MariaDB/MySQL
- L2J server with `characters` table

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure `.env`:
```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=your_username
DB_PASSWORD=your_password
DB_NAME=l2jdb

PORT=3001
UPDATE_INTERVAL=2000

MAP_MIN_X=-327680
MAP_MAX_X=229376
MAP_MIN_Y=-262144
MAP_MAX_Y=294912
```

3. Place your world map as `public/map.jpg`.

4. Run:
```bash
npm start
```

5. Open http://localhost:3001

## Map Calibration

Adjust `MAP_MIN_X`, `MAP_MAX_X`, `MAP_MIN_Y`, `MAP_MAX_Y` in `.env` to match your map image boundaries.

## Database

Queries `characters` table: `char_name`, `x`, `y`, `z`, `level`, `online`.


## License

MIT

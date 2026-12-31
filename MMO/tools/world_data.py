"""Size and roads of Maplewood for the load test. The game itself uses netlify/server/world-data.ts."""

WORLD_WIDTH = 3200
WORLD_HEIGHT = 2200
CELL_SIZE = 400  # Spatial hash grid cell size for MMO Area-of-Interest (AOI) culling
AOI_RADIUS = 950  # Viewport + margin culling radius in world pixels

# Major 1950s Maplewood road network (rects in world coordinates)
ROADS = [
    # Horizontal avenues
    {"x": 120, "y": 420, "w": 2960, "h": 110, "name": "Maple Lane (Suburbs)"},
    {"x": 120, "y": 1060, "w": 2960, "h": 130, "name": "Main Street (Downtown)"},
    {"x": 120, "y": 1700, "w": 2960, "h": 110, "name": "Foundry Boulevard (Industry)"},
    # Vertical streets
    {"x": 420, "y": 140, "w": 110, "h": 1920, "name": "Oak Avenue"},
    {"x": 1520, "y": 140, "w": 120, "h": 1920, "name": "Lincoln Way"},
    {"x": 2620, "y": 140, "w": 110, "h": 1920, "name": "Chrome Drive"},
]

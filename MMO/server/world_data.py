"""Shared 1950s Maplewood open-world map, economy, cars, jobs, house tiers, and partners."""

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

# Enterable buildings & landmarks
BUILDINGS = [
    {
        "id": "home",
        "name": "Your 1955 Ranch Home",
        "district": "Maple Lane",
        "x": 640, "y": 160, "w": 320, "h": 210,
        "door": {"x": 800, "y": 388},
        "color": "#7ec4b6", "roof": "#c45a47", "trim": "#f7f1de",
        "type": "home",
        "desc": "Manage your home, pay bills, furnish rooms, rest to start a new day, and spend time with your partner.",
    },
    {
        "id": "neighbor_house_1",
        "name": "Miller Residence",
        "district": "Maple Lane",
        "x": 1060, "y": 160, "w": 280, "h": 200,
        "door": {"x": 1200, "y": 378},
        "color": "#f4d08c", "roof": "#7b6254", "trim": "#fff8e8",
        "type": "mailbox",
        "desc": "A tidy suburban home with a white picket fence and a red-flag mailbox.",
    },
    {
        "id": "neighbor_house_2",
        "name": "Jenkins Residence",
        "district": "Maple Lane",
        "x": 1820, "y": 160, "w": 290, "h": 200,
        "door": {"x": 1965, "y": 378},
        "color": "#f0a69d", "roof": "#5c5460", "trim": "#fff8e8",
        "type": "mailbox",
        "desc": "Classic pastel ranch with a manicured lawn and chrome mailbox.",
    },
    {
        "id": "diner",
        "name": "Starlight Chrome Diner",
        "district": "Main Street",
        "x": 620, "y": 760, "w": 380, "h": 240,
        "door": {"x": 810, "y": 1020},
        "color": "#d94f4f", "roof": "#c8d4dc", "trim": "#54d1c9",
        "type": "diner",
        "job_id": "diner_cook",
        "desc": "Neon chrome diner! Work daily short-order shifts ($18/shift + tips) or meet & date townsfolk over milkshakes.",
    },
    {
        "id": "bank",
        "name": "First National Bank & Realty",
        "district": "Main Street",
        "x": 1100, "y": 760, "w": 340, "h": 240,
        "door": {"x": 1270, "y": 1020},
        "color": "#d7cfb9", "roof": "#53606e", "trim": "#d6b05c",
        "type": "bank",
        "desc": "Review your 1955 expense ledger, pay bills & mortgage, or upgrade your family home.",
    },
    {
        "id": "post_office",
        "name": "Maplewood Post & Courier",
        "district": "Main Street",
        "x": 1760, "y": 760, "w": 340, "h": 240,
        "door": {"x": 1930, "y": 1020},
        "color": "#5d82a6", "roof": "#425366", "trim": "#f3ead2",
        "type": "post_office",
        "job_id": "mail_driver",
        "desc": "Start daily driving mail-delivery routes across Maplewood! Earn $26 per completed route.",
    },
    {
        "id": "dealership",
        "name": "Rocket Motors & Gas",
        "district": "Main Street",
        "x": 2200, "y": 760, "w": 360, "h": 240,
        "door": {"x": 2380, "y": 1020},
        "color": "#4ab7a9", "roof": "#e8c468", "trim": "#ffffff",
        "type": "dealership",
        "desc": "Fill up at $0.29/gallon, tune up your engine, or upgrade to a tail-finned 1955 classic!",
    },
    {
        "id": "gazebo",
        "name": "Town Square Park & Gazebo",
        "district": "Downtown South",
        "x": 1080, "y": 1270, "w": 360, "h": 320,
        "door": {"x": 1260, "y": 1250},
        "color": "#6fb06c", "roof": "#f2ead7", "trim": "#d6b05c",
        "type": "park",
        "desc": "Meet neighbors, chat with online players, and take your partner on romantic evening strolls.",
    },
    {
        "id": "factory",
        "name": "Apex Radio & Auto Works",
        "district": "Foundry Blvd",
        "x": 1780, "y": 1350, "w": 460, "h": 280,
        "door": {"x": 2010, "y": 1650},
        "color": "#8c6454", "roof": "#474d57", "trim": "#d9a24c",
        "type": "factory",
        "job_id": "factory_line",
        "desc": "High-paying 1950s assembly-line shift! Time rivets & quality checks to earn $32/shift + bonus.",
    },
    {
        "id": "cinema",
        "name": "Bijou Starlight Cinema",
        "district": "Downtown South",
        "x": 620, "y": 1290, "w": 360, "h": 260,
        "door": {"x": 800, "y": 1268},
        "color": "#a8445c", "roof": "#2f3242", "trim": "#f5d061",
        "type": "cinema",
        "desc": "Classic 1955 picture palace! Take your partner to a double feature ($6) for big romance boosts.",
    },
]

# Classic 1950s cars available to own & drive
CARS = {
    "coupe_52": {
        "id": "coupe_52",
        "name": "1952 Maple Economy Coupe",
        "price": 0,
        "max_speed": 310,
        "accel": 340,
        "turn_rate": 2.9,
        "color": "#d6c59c",
        "accent": "#4a5b66",
        "fuel_cap": 100.0,
    },
    "sedan_55": {
        "id": "sedan_55",
        "name": "1955 Bel-Air Turquoise Sedan",
        "price": 180,
        "max_speed": 410,
        "accel": 450,
        "turn_rate": 3.2,
        "color": "#48bfb2",
        "accent": "#f7f3e8",
        "fuel_cap": 120.0,
    },
    "convertible_57": {
        "id": "convertible_57",
        "name": "1957 Cherry Rocket Convertible",
        "price": 420,
        "max_speed": 500,
        "accel": 560,
        "turn_rate": 3.5,
        "color": "#d93b44",
        "accent": "#ffe8a3",
        "fuel_cap": 135.0,
    },
}

# House tiers & Mid-century furnishings
HOUSE_TIERS = [
    {"tier": 0, "name": "Maple Lane Starter Bungalow", "cost": 0, "daily_mortgage": 12.0, "daily_utilities": 4.0, "max_energy": 100},
    {"tier": 1, "name": "Sunlit Suburban Ranch", "cost": 220, "daily_mortgage": 18.0, "daily_utilities": 6.0, "max_energy": 120},
    {"tier": 2, "name": "Mid-Century Modern Estate", "cost": 550, "daily_mortgage": 26.0, "daily_utilities": 9.0, "max_energy": 145},
]

FURNITURE_ITEMS = [
    {"id": "hifi_radio", "name": "Walnut Hi-Fi Console Radio", "price": 35, "happiness": 10, "desc": "+10 daily mood & jazz vibes"},
    {"id": "turquoise_fridge", "name": "1955 Turquoise Frigidaire", "price": 55, "happiness": 12, "desc": "Cuts daily grocery bill by $2"},
    {"id": "bw_tv", "name": "17-Inch Console Television", "price": 85, "happiness": 18, "desc": "+18 daily mood & cozy partner nights"},
    {"id": "patio_grill", "name": "Backyard Charcoal Patio Grill", "price": 65, "happiness": 14, "desc": "Great for weekend neighbor cookouts"},
    {"id": "midcentury_sofa", "name": "Mustard Tufted Sofa Set", "price": 75, "happiness": 15, "desc": "+15 energy recovery when resting"},
]

# Townsfolk you can befriend, date, and ask to become your partner!
PARTNERS = [
    {
        "id": "betty",
        "name": "Betty Miller",
        "role": "Starlight Diner Waitress & Baker",
        "hangout": "diner",
        "favorite": "Cherry Milkshake",
        "bio": "Always smiling behind the chrome counter; dreams of opening Maplewood's best pie shop.",
        "color": "#e87a90",
        "x": 855, "y": 1030,
    },
    {
        "id": "arthur",
        "name": "Arthur Vance",
        "role": "Junior Architect at Town Hall",
        "hangout": "gazebo",
        "favorite": "Jazz LP Record",
        "bio": "Sketches sleek mid-century homes in the park and loves classic cars.",
        "color": "#4f81bd",
        "x": 1295, "y": 1290,
    },
    {
        "id": "clara",
        "name": "Clara Jenkins",
        "role": "Bijou Cinema Projectionist",
        "hangout": "cinema",
        "favorite": "Fresh Roses",
        "bio": "Knows every Technicolor film by heart and loves midnight drives.",
        "color": "#9b6bc2",
        "x": 835, "y": 1275,
    },
    {
        "id": "johnny",
        "name": "Johnny Brooks",
        "role": "Rocket Motors Master Mechanic",
        "hangout": "dealership",
        "favorite": "Chrome Polish Kit",
        "bio": "Can tune a V8 blindfolded; loyal, warm, and always up for a cruise down Main Street.",
        "color": "#e09f3e",
        "x": 2415, "y": 1035,
    },
]

# Delivery dropoff points for the open-world Mail Driver job
DELIVERY_STOPS = [
    {"id": "miller_box", "name": "Miller Residence Mailbox", "x": 1200, "y": 395},
    {"id": "jenkins_box", "name": "Jenkins Residence Mailbox", "x": 1965, "y": 395},
    {"id": "diner_box", "name": "Starlight Diner Drop", "x": 810, "y": 1035},
    {"id": "bank_box", "name": "First National Bank Drop", "x": 1270, "y": 1035},
    {"id": "factory_box", "name": "Apex Factory Gate", "x": 2010, "y": 1665},
    {"id": "cinema_box", "name": "Bijou Cinema Box Office", "x": 800, "y": 1255},
]

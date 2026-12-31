#!/usr/bin/env python3
"""
Maplewood 1955 — Multi-Socket WebSocket MMO Load & Latency Benchmark
Pure Python 3 stdlib (asyncio + RFC 6455 masked client frames).

Spawns N real concurrent WebSocket players driving around 1950s Maplewood,
sending 10 Hz movement updates + periodic ping probes, and reports:
  - Connection success rate & throughput
  - P50 / P95 / P99 round-trip latency (ms)
  - Server tick latency, Spatial Hash AOI culling %, and bandwidth (KB/s)
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import math
import os
import random
import ssl
import struct
import time
import urllib.request

from world_data import ROADS, WORLD_HEIGHT, WORLD_WIDTH

TLS = ssl.create_default_context()


def ws_encode_client_text(payload: str) -> bytes:
    """RFC 6455 masked text frame (client -> server MUST be masked)."""
    data = payload.encode("utf-8")
    n = len(data)
    mask = os.urandom(4)
    if n < 126:
        header = struct.pack("!BB", 0x81, 0x80 | n)
    elif n < 65536:
        header = struct.pack("!BBH", 0x81, 0x80 | 126, n)
    else:
        header = struct.pack("!BBQ", 0x81, 0x80 | 127, n)
    masked = bytes(data[i] ^ mask[i & 3] for i in range(n))
    return header + mask + masked


async def ws_read_server_frame(reader: asyncio.StreamReader):
    """Read one unmasked RFC 6455 frame from server."""
    try:
        hdr = await reader.readexactly(2)
    except (asyncio.IncompleteReadError, ConnectionResetError, BrokenPipeError, asyncio.CancelledError):
        return None, None
    b1, b2 = hdr[0], hdr[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]
    mask_key = await reader.readexactly(4) if masked else None
    payload = bytearray(await reader.readexactly(length))
    if masked and mask_key:
        for i in range(length):
            payload[i] ^= mask_key[i & 3]
    return opcode, bytes(payload)


async def run_bot(
    bot_idx: int,
    host: str,
    port: int,
    duration: float,
    stats: dict,
    start_barrier: asyncio.Event,
    admin_key: str = "",
):
    reader = None
    writer = None
    try:
        reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port, ssl=TLS if port == 443 else None), timeout=5.0)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET /ws HTTP/1.1\r\n"
            f"Host: {host if port == 443 else f'{host}:{port}'}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        writer.write(req.encode())
        await writer.drain()

        # Read HTTP 101 response headers
        status_line = await asyncio.wait_for(reader.readline(), timeout=5.0)
        if b"101" not in status_line:
            stats["connect_fail"] += 1
            return
        while True:
            line = await reader.readline()
            if not line or line == b"\r\n":
                break

        stats["connected"] += 1

        # Send join packet
        join_msg = json.dumps({"type": "join", "name": f"LoadBot_{bot_idx:03d}", "is_bot": True, "admin_key": admin_key})
        writer.write(ws_encode_client_text(join_msg))
        await writer.drain()

        # Pick a road to cruise along
        road = random.choice(ROADS)
        horiz = road["w"] > road["h"]
        direction = random.choice([-1, 1])
        x = random.uniform(road["x"] + 50, road["x"] + road["w"] - 50)
        y = random.uniform(road["y"] + 25, road["y"] + road["h"] - 25)
        speed = random.uniform(160.0, 230.0)
        angle = 0.0 if (horiz and direction > 0) else (math.pi if horiz else (math.pi * 0.5 * direction))

        stop_event = asyncio.Event()
        write_lock = asyncio.Lock()

        async def reader_loop():
            while not stop_event.is_set():
                opcode, payload = await ws_read_server_frame(reader)
                if opcode is None or opcode == 0x8:
                    break
                if opcode != 0x1:
                    continue
                stats["rx_packets"] += 1
                stats["rx_bytes"] += len(payload)
                try:
                    msg = json.loads(payload.decode("utf-8"))
                except Exception:
                    continue
                mtype = msg.get("type")
                if mtype == "pong":
                    sent_ts = float(msg.get("ts", 0))
                    if sent_ts > 0:
                        rtt_ms = (time.perf_counter() - sent_ts) * 1000.0
                        stats["rtts_ms"].append(rtt_ms)
                elif mtype == "state":
                    stats["state_packets"] += 1
                    stats["visible_samples"].append(len(msg.get("ents", [])))

        recv_task = asyncio.create_task(reader_loop())

        await start_barrier.wait()
        t_end = time.perf_counter() + duration
        next_ping = time.perf_counter() + random.uniform(0.2, 1.0)
        dt = 0.1  # 10 Hz movement upstream

        while time.perf_counter() < t_end and not recv_task.done():
            if horiz:
                x += direction * speed * dt
                if x < road["x"] + 35:
                    direction = 1
                    angle = 0.0
                elif x > road["x"] + road["w"] - 35:
                    direction = -1
                    angle = math.pi
            else:
                y += direction * speed * dt
                if y < road["y"] + 35:
                    direction = 1
                    angle = math.pi * 0.5
                elif y > road["y"] + road["h"] - 35:
                    direction = -1
                    angle = -math.pi * 0.5

            x = max(50.0, min(WORLD_WIDTH - 50.0, x))
            y = max(50.0, min(WORLD_HEIGHT - 50.0, y))

            move_payload = json.dumps(
                {
                    "type": "move",
                    "x": round(x, 1),
                    "y": round(y, 1),
                    "a": round(angle, 2),
                    "drv": 1,
                    "cx": round(x, 1),
                    "cy": round(y, 1),
                    "ca": round(angle, 2),
                },
                separators=(",", ":"),
            )
            async with write_lock:
                writer.write(ws_encode_client_text(move_payload))
                stats["tx_packets"] += 1
                now = time.perf_counter()
                if now >= next_ping:
                    ping_payload = json.dumps({"type": "ping", "ts": now}, separators=(",", ":"))
                    writer.write(ws_encode_client_text(ping_payload))
                    stats["tx_packets"] += 1
                    next_ping = now + 1.0
                await writer.drain()

            await asyncio.sleep(dt)

        stop_event.set()
        recv_task.cancel()
        try:
            await recv_task
        except asyncio.CancelledError:
            pass
    except Exception:
        stats["errors"] += 1
    finally:
        if writer:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass


def fetch_server_metrics(host: str, port: int) -> dict:
    try:
        with urllib.request.urlopen(f"{'https' if port == 443 else 'http'}://{host}:{port}/api/metrics", timeout=3.0) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"error": str(exc)}


def percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(math.ceil((pct / 100.0) * len(sorted_vals))) - 1))
    return sorted_vals[idx]


async def run_benchmark(host: str, port: int, bots: int, duration: float, admin_key: str = ""):
    print(f"Maplewood 1955 MMO Load Test -> ws://{host}:{port}/ws")
    print(f"Spawning {bots} real WebSocket player clients for {duration:.1f}s...\n")

    stats = {
        "connected": 0,
        "connect_fail": 0,
        "errors": 0,
        "tx_packets": 0,
        "rx_packets": 0,
        "state_packets": 0,
        "rx_bytes": 0,
        "rtts_ms": [],
        "visible_samples": [],
    }
    start_barrier = asyncio.Event()

    tasks = [
        asyncio.create_task(run_bot(i + 1, host, port, duration, stats, start_barrier, admin_key))
        for i in range(bots)
    ]

    # Wait briefly for all bots to finish handshake
    t_wait = time.perf_counter()
    while stats["connected"] + stats["connect_fail"] + stats["errors"] < bots:
        if time.perf_counter() - t_wait > 8.0:
            break
        await asyncio.sleep(0.05)

    t0 = time.perf_counter()
    start_barrier.set()

    # Sample server metrics near the peak of the run (75% through)
    await asyncio.sleep(max(0.5, duration * 0.75))
    peak_metrics = fetch_server_metrics(host, port)

    await asyncio.gather(*tasks, return_exceptions=True)
    elapsed = max(0.001, time.perf_counter() - t0)

    rtts = sorted(stats["rtts_ms"])
    avg_vis = (
        sum(stats["visible_samples"]) / len(stats["visible_samples"])
        if stats["visible_samples"]
        else 0.0
    )

    print("=" * 62)
    print(" MAPLEWOOD 1955 — MMO BENCHMARK RESULTS")
    print("=" * 62)
    print(f" Connected WS Clients : {stats['connected']} / {bots}  (fail: {stats['connect_fail']}, err: {stats['errors']})")
    print(f" Duration             : {elapsed:.2f} s")
    print(f" Upstream Moves/Pings : {stats['tx_packets']:,} ({stats['tx_packets'] / elapsed:,.1f} msg/s)")
    print(f" Downstream Snapshots : {stats['state_packets']:,} ({stats['state_packets'] / elapsed:,.1f} snap/s)")
    print(f" Downstream Volume    : {stats['rx_bytes'] / 1024.0:,.1f} KB ({(stats['rx_bytes'] / 1024.0) / elapsed:,.1f} KB/s)")
    if rtts:
        print(
            f" RTT Latency (ms)     : P50={percentile(rtts, 50):.2f}  "
            f"P95={percentile(rtts, 95):.2f}  P99={percentile(rtts, 99):.2f}  "
            f"Max={rtts[-1]:.2f}"
        )
    else:
        print(" RTT Latency (ms)     : (no pong samples recorded)")
    print(f" Avg Visible Ents/Bot : {avg_vis:.1f}")
    print("-" * 62)
    if "error" not in peak_metrics:
        budget_pct = (peak_metrics.get("avg_tick_ms", 0.0) / (1000.0 / peak_metrics.get("tick_hz", 20.0))) * 100.0
        print(f" Server Peak Entities : {peak_metrics.get('total_entities')} ({peak_metrics.get('connected_clients')} WS + {peak_metrics.get('simulated_bots')} sim)")
        print(f" Server Tick Time     : {peak_metrics.get('tick_ms'):.2f} ms last / {peak_metrics.get('avg_tick_ms'):.2f} ms avg ({budget_pct:.1f}% of 50ms 20Hz budget)")
        print(f" Spatial AOI Culling  : {'ON' if peak_metrics.get('aoi_enabled') else 'OFF'} ({peak_metrics.get('aoi_cull_pct')}% culled)")
        print(f" Server Bandwidth     : {peak_metrics.get('bandwidth_kbps')} KB/s")
    else:
        print(f" Server Metrics Error : {peak_metrics['error']}")
    print("=" * 62)


def main():
    parser = argparse.ArgumentParser(description="Maplewood 1955 WebSocket MMO Load Benchmark")
    parser.add_argument("--host", default="127.0.0.1", help="Server host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8889, help="Server port; 443 uses TLS (default: 8889)")
    parser.add_argument("--bots", type=int, default=50, help="Concurrent WebSocket players (default: 50)")
    parser.add_argument("--duration", type=float, default=10.0, help="Benchmark duration in seconds (default: 10)")
    parser.add_argument("--admin-key", default="", help="Admin key if server has ALLOW_PUBLIC_BENCH=0")
    args = parser.parse_args()
    asyncio.run(run_benchmark(args.host, args.port, args.bots, args.duration, args.admin_key))


if __name__ == "__main__":
    main()

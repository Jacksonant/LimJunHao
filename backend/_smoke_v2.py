"""Verify the new realtime_v2 client receives boss broadcasts."""
import asyncio, logging, os
logging.basicConfig(level=logging.INFO, format="%(name)s %(levelname)s %(message)s")
from dotenv import load_dotenv
load_dotenv()

import realtime_v2

URL = os.environ["SUPABASE_URL"]
KEY = os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
ROOM_ID = "038af694-1638-456a-bc31-c2c2ada62606"
TOPIC = f"room:{ROOM_ID}:state"

received = []

def on_boss(event_name, payload):
    received.append(("boss", payload.get("hp"), payload.get("p")))

def on_tank(event_name, payload):
    received.append(("tank", payload.get("id"), payload.get("p")))

async def main():
    client = realtime_v2.RealtimeClient(URL, KEY)
    await client.start()
    ch = client.channel(TOPIC)
    ch.on_broadcast("boss", on_boss)
    ch.on_broadcast("tank", on_tank)
    ok = await client.subscribe(ch)
    print(f"subscribe ok={ok}")
    await asyncio.sleep(3.5)
    print(f"received {len(received)} events:")
    for r in received[:6]:
        print(" ", r)
    await client.stop()

asyncio.run(main())

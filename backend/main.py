from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from chatbot import AdvancedChatbot
from tools import ChatbotWithTools
from rag import RAGChatbot
from dotenv import load_dotenv
from ocr_runner import run_ocr_pipeline, start_ocr_job, get_ocr_job
from boss_loop import boss_loop
import logging
import os
import traceback

# Surface our boss-loop logger lines (websocket connect, room subscribe,
# AI events) — uvicorn's default log config doesn't enable user loggers.
logging.basicConfig(level=logging.INFO)
logging.getLogger("northkorea.boss").setLevel(logging.INFO)
logging.getLogger("northkorea.realtime").setLevel(logging.INFO)

load_dotenv()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Start the authoritative NorthKorea boss loop on boot so that /health
    # returns a live boss state as soon as the Render free-tier cold start
    # finishes. Stop cleanly on shutdown.
    await boss_loop.start()
    try:
        yield
    finally:
        await boss_loop.stop()


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "https://limjunhao.com",
        "https://www.limjunhao.com",
        "https://limjunhao.netlify.app",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

chatbot = AdvancedChatbot()
tool_chatbot = ChatbotWithTools()
rag_chatbot = RAGChatbot()

class ChatRequest(BaseModel):
    user_id: str
    message: str
    mode: str = "basic"  # basic, tools, rag
    system_prompt: str = None

class KnowledgeRequest(BaseModel):
    text: str

class ClearRequest(BaseModel):
    user_id: str

class OCRRequest(BaseModel):
    image_base64: str
    lang: str = "en"

class BossDamageRequest(BaseModel):
    amount: int
    from_id: str = ""
    room_id: str

class PickupTakeRequest(BaseModel):
    pickup_id: str
    from_id: str = ""
    room_id: str

class PlayerDamageRequest(BaseModel):
    room_id: str
    from_id: str
    to_id: str
    amount: int
    weapon: str = "shell"

class PlayerHeartbeatRequest(BaseModel):
    room_id: str
    anon_id: str
    x: float = 0.0
    z: float = 0.0
    # True while the player is joined but hasn't pressed play yet: keeps
    # their seat (not a ghost) without making them a boss target.
    idle: bool = False

class VoiceTokenRequest(BaseModel):
    room_id: str
    anon_id: str
    name: str

@app.post("/chat")
async def chat(request: ChatRequest):
    try:
        if request.mode == "tools":
            messages = [{"role": "user", "content": request.message}]
            response = tool_chatbot.chat_with_tools(messages)
        elif request.mode == "rag":
            response = rag_chatbot.chat_with_rag(request.message)
        else:
            response = chatbot.chat(request.user_id, request.message, request.system_prompt)
        
        return {"response": response}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/add-knowledge")
async def add_knowledge(request: KnowledgeRequest):
    try:
        rag_chatbot.add_knowledge(request.text)
        return {"status": "added", "message": "Knowledge added successfully"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/clear")
async def clear(request: ClearRequest):
    try:
        chatbot.clear_history(request.user_id)
        return {"status": "cleared", "message": "Conversation history cleared"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/ocr")
async def ocr(request: OCRRequest):
    try:
        payload = run_ocr_pipeline(request.image_base64, request.lang)
        return payload
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/ocr/start")
async def ocr_start(request: OCRRequest):
    try:
        job_id = start_ocr_job(request.image_base64, request.lang)
        return {"jobId": job_id, "status": "queued"}
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/ocr/status/{job_id}")
async def ocr_status(job_id: str):
    try:
        job = get_ocr_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="OCR job not found")
        return job
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/")
async def root():
    return {"message": "Advanced AI Chatbot API", "status": "running"}


@app.get("/health")
async def health():
    """Wake probe + liveness check for the NorthKorea boss loop.

    The Next.js /api/boss/health route forwards here. Clients poll this on
    entering the game section (to wake Render free-tier cold starts) and
    every ~10 min while the section is visible (to keep the backend warm).
    """
    return {"status": "ok", **boss_loop.status()}


@app.post("/boss/damage")
async def boss_damage(req: BossDamageRequest):
    """Apply player-reported damage to the authoritative boss in a room.

    Client-trusted: no anti-cheat. Portfolio site, not competitive.
    """
    return boss_loop.apply_damage(req.room_id, req.amount, req.from_id)


@app.post("/boss/pickup/take")
async def boss_pickup_take(req: PickupTakeRequest):
    """First-wins arbitration for a health pickup in a room. Returns:
       { ok: bool, heal: int, remaining: int }
    The caller should only apply +heal HP locally if ok=true.
    """
    return boss_loop.take_pickup(req.room_id, req.pickup_id, req.from_id)


@app.post("/player/damage")
async def player_damage(req: PlayerDamageRequest):
    """Server-authoritative inter-player damage.

    The shooter reports a hit and the backend decides if it lands, who gets
    credit, whether it was the killing blow, and what the victim's new HP is.
    Clients should update HP locally as optimistic UI but treat the next
    broadcast (and this response) as the source of truth.
    """
    return boss_loop.apply_player_damage(
        req.room_id, req.from_id, req.to_id, req.amount, req.weapon
    )


@app.post("/player/heartbeat")
async def player_heartbeat(req: PlayerHeartbeatRequest):
    """1Hz position ping from each playing client. The boss AI reads these
    to pick targets. We tried reading positions from the Supabase Realtime
    websocket, but Supabase doesn't fan out websocket-published broadcasts
    to other websocket subscribers — only the REST broadcast API delivers
    to all. So we keep a simple 1Hz HTTP heartbeat instead."""
    return boss_loop.player_heartbeat(req.room_id, req.anon_id, req.x, req.z, req.idle)


@app.post("/voice/token")
async def voice_token(req: VoiceTokenRequest):
    """LiveKit SFU token minting for large rooms.

    Returns:
      { enabled: bool, token?: str, url?: str, reason?: str }

    When LIVEKIT_* env vars are set, mints a short-lived JWT giving the
    caller join-and-publish access to a LiveKit room named after the game
    room. When env vars are missing, returns enabled=false so the client
    falls back to the WebRTC mesh.
    """
    livekit_url = os.environ.get("LIVEKIT_URL", "")
    livekit_key = os.environ.get("LIVEKIT_API_KEY", "")
    livekit_secret = os.environ.get("LIVEKIT_API_SECRET", "")
    if not (livekit_url and livekit_key and livekit_secret):
        return {"enabled": False, "reason": "livekit_not_configured"}

    try:
        # livekit-server-sdk is an optional dependency. Import lazily so
        # the rest of the backend works without it installed.
        from livekit import api  # type: ignore

        token = (
            api.AccessToken(livekit_key, livekit_secret)
            .with_identity(req.anon_id)
            .with_name(req.name or "Anon")
            .with_grants(
                api.VideoGrants(
                    room_join=True,
                    room=f"nk-{req.room_id}",
                    can_publish=True,
                    can_subscribe=True,
                )
            )
            .to_jwt()
        )
        return {"enabled": True, "token": token, "url": livekit_url}
    except ImportError:
        return {"enabled": False, "reason": "livekit_sdk_not_installed"}
    except Exception as e:
        return {"enabled": False, "reason": f"livekit_error:{e}"}

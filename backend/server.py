from fastapi import FastAPI, APIRouter, HTTPException, Depends, status, BackgroundTasks, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument
from collections import defaultdict, deque
import time
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, EmailStr, field_validator
from typing import List, Optional, Union, Literal
import uuid
import secrets
from datetime import datetime, date, timezone, timedelta
from dateutil.relativedelta import relativedelta
from passlib.context import CryptContext
from jose import JWTError, jwt
import qrcode
from io import BytesIO
import base64
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, black, white
from reportlab.lib.units import inch, mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# JWT Settings
SECRET_KEY = os.environ['JWT_SECRET']
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24  # 24 hours

# Password hashing
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Security
security = HTTPBearer()
optional_security = HTTPBearer(auto_error=False)

# Create the main app
app = FastAPI(title="D-Fence Warranty Management API")

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# ============== MODELS ==============

class UserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class ForgotPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str

class UserResponse(BaseModel):
    id: str
    email: str
    name: str
    created_at: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse

class WarrantyCreate(BaseModel):
    customer_name: Optional[str] = ""
    customer_email: Optional[str] = ""
    customer_phone: Optional[str] = ""
    service_type: Optional[str] = ""  # PPF, Wrap, Window Filming
    vehicle_type: Optional[str] = ""  # Sedan, SUV, etc.
    vehicle_make: Optional[str] = ""
    vehicle_model: Optional[str] = ""
    vehicle_year: Optional[str] = ""
    vehicle_vin: Optional[str] = None
    vehicle_color: Optional[str] = None
    ppf_product: Optional[str] = ""
    ppf_thickness: Optional[str] = ""  # 150 Micron to 250 Micron
    material: Optional[str] = ""
    ppf_coverage: Optional[Union[List[str], str]] = []  # Coverage areas list or legacy single string
    installation_date: Optional[str] = None
    warranty_years: Optional[int] = 5
    free_washes_total: Optional[int] = Field(default=0, ge=0, le=50)
    wash_valid_till: Optional[str] = None
    wash_schedule: Optional[Literal["weekly", "flexible"]] = "flexible"
    images: Optional[List[str]] = []

    @field_validator("warranty_years", mode="before")
    @classmethod
    def empty_warranty_years_to_default(cls, v):
        if v is None or (isinstance(v, str) and not v.strip()):
            return 5
        return v

    @field_validator("free_washes_total", mode="before")
    @classmethod
    def empty_free_washes_to_default(cls, v):
        if v is None or (isinstance(v, str) and not v.strip()):
            return 0
        return v

    @field_validator("wash_schedule", mode="before")
    @classmethod
    def empty_wash_schedule_to_default(cls, v):
        if v is None or (isinstance(v, str) and not v.strip()):
            return "flexible"
        return v

class WarrantyResponse(BaseModel):
    id: str
    warranty_code: str
    customer_name: str
    customer_email: str
    customer_phone: str
    service_type: str
    vehicle_type: str
    vehicle_make: str
    vehicle_model: str
    vehicle_year: str
    vehicle_vin: Optional[str] = None
    vehicle_color: Optional[str] = None
    ppf_product: str
    ppf_thickness: str
    material: str = "-"
    ppf_coverage: Union[List[str], str]
    installation_date: str
    warranty_years: int
    free_washes_total: int = 0
    wash_valid_till: Optional[str] = None
    wash_schedule: str = "flexible"
    washes: List[dict] = []
    expiry_date: str
    status: str
    qr_code: str
    images: Optional[List[str]] = []
    created_at: str
    created_by: str

class PublicWashEntry(BaseModel):
    date: str
    done_by_label: str = "Staff"
    week_number: Optional[int] = None

class PublicWarrantyResponse(BaseModel):
    id: str
    warranty_code: str
    customer_name: str
    service_type: str
    vehicle_type: str
    vehicle_make: str
    vehicle_model: str
    vehicle_year: str
    vehicle_color: Optional[str] = None
    ppf_product: str
    ppf_thickness: str
    material: str = "-"
    ppf_coverage: Union[List[str], str]
    installation_date: str
    warranty_years: int
    free_washes_total: int = 0
    wash_valid_till: Optional[str] = None
    wash_schedule: str = "flexible"
    washes: List[PublicWashEntry] = []
    expiry_date: str
    status: str
    created_at: str

class WashSummaryResponse(BaseModel):
    warranty_id: str
    free_washes_total: int
    washes_used: int
    washes_remaining: int
    wash_valid_till: Optional[str] = None
    wash_schedule: str = "flexible"
    washes: List[PublicWashEntry] = []

class WarrantyVerifyResponse(BaseModel):
    is_valid: bool
    warranty: Optional[PublicWarrantyResponse] = None
    message: str

class DashboardStats(BaseModel):
    total_warranties: int
    active_warranties: int
    expiring_soon: int
    expired_warranties: int
    monthly_data: List[dict]

# ============== HELPER FUNCTIONS ==============

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)

def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=15)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt

async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        token = credentials.credentials
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id: str = payload.get("sub")
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    
    user = await db.users.find_one({"id": user_id}, {"_id": 0})
    if user is None:
        raise credentials_exception
    return user

async def get_optional_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(optional_security),
) -> Optional[dict]:
    """Return authenticated user if a valid Bearer token is provided, else None."""
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = jwt.decode(credentials.credentials, SECRET_KEY, algorithms=[ALGORITHM])
        user_id: Optional[str] = payload.get("sub")
        if user_id is None:
            return None
    except JWTError:
        return None
    return await db.users.find_one({"id": user_id}, {"_id": 0})

def generate_warranty_code() -> str:
    """Generate a unique warranty code like DF-XXXX-XXXX"""
    import random
    import string
    chars = string.ascii_uppercase + string.digits
    part1 = ''.join(random.choices(chars, k=4))
    part2 = ''.join(random.choices(chars, k=4))
    return f"DF-{part1}-{part2}"

def generate_qr_code(data: str) -> str:
    """Generate QR code and return as base64 string"""
    qr = qrcode.QRCode(version=1, box_size=10, border=5)
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buffer = BytesIO()
    img.save(buffer, format='PNG')
    buffer.seek(0)
    return base64.b64encode(buffer.getvalue()).decode()

def normalize_calendar_date_iso(value: str) -> str:
    """Normalize YYYY-MM-DD or ISO datetime string to YYYY-MM-DDT00:00:00Z."""
    s = value.strip()
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        parsed_date = date.fromisoformat(s)
        return f"{parsed_date.isoformat()}T00:00:00Z"
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        parsed_date = dt.date()
    else:
        parsed_date = dt.astimezone(IST).date()
    return f"{parsed_date.isoformat()}T00:00:00Z"

def calculate_expiry_date(installation_date: str, warranty_years: int) -> str:
    """Calculate warranty expiry date by adding calendar years."""
    normalized_install = normalize_calendar_date_iso(installation_date)
    install_date = datetime.fromisoformat(normalized_install.replace('Z', '+00:00'))
    expiry_date = install_date + relativedelta(years=warranty_years)
    return expiry_date.strftime("%Y-%m-%dT%H:%M:%SZ")

def get_warranty_status(expiry_date: Optional[str]) -> str:
    """Determine warranty status based on expiry date"""
    if not expiry_date:
        return "expired"
    try:
        expiry = datetime.fromisoformat(str(expiry_date).replace('Z', '+00:00'))
    except ValueError:
        return "expired"
    now = datetime.now(timezone.utc)
    
    # Ensure both datetimes are timezone-aware
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    
    if expiry < now:
        return "expired"
    elif expiry < now + timedelta(days=30):
        return "expiring_soon"
    else:
        return "active"

def format_coverage(coverage) -> str:
    """Format coverage list or legacy string as a comma-separated string."""
    if isinstance(coverage, list):
        cleaned = [str(item).strip() for item in coverage if item and str(item).strip()]
        return ", ".join(cleaned) if cleaned else "N/A"
    return str(coverage).strip() if coverage and str(coverage).strip() else "N/A"

def validate_warranty_images(images: Optional[List[str]]) -> List[str]:
    """Validate optional base64 image list (max 5 images, each under ~500 KB)."""
    if not images:
        return []
    if len(images) > 5:
        raise HTTPException(status_code=400, detail="Maximum 5 vehicle photos allowed")
    for img in images:
        if not isinstance(img, str) or len(img.encode("utf-8")) > 700_000:
            raise HTTPException(status_code=400, detail="Each image must be under 500 KB")
    return images

def _normalize_warranty_doc(warranty: dict, include_images: bool = False) -> dict:
    """Populate defaults for fields missing or empty on warranty documents."""
    expiry_raw = warranty.get("expiry_date")
    warranty["status"] = get_warranty_status(expiry_raw)
    warranty["customer_name"] = warranty.get("customer_name") or ""
    warranty["customer_email"] = warranty.get("customer_email") or ""
    warranty["customer_phone"] = warranty.get("customer_phone") or ""
    warranty["service_type"] = warranty.get("service_type") or ""
    warranty["vehicle_type"] = warranty.get("vehicle_type") or ""
    warranty["vehicle_make"] = warranty.get("vehicle_make") or ""
    warranty["vehicle_model"] = warranty.get("vehicle_model") or ""
    warranty["vehicle_year"] = warranty.get("vehicle_year") or ""
    warranty["ppf_product"] = warranty.get("ppf_product") or ""
    warranty["ppf_thickness"] = warranty.get("ppf_thickness") or ""
    warranty["material"] = warranty.get("material") or "-"
    warranty["ppf_coverage"] = warranty.get("ppf_coverage") if warranty.get("ppf_coverage") is not None else []
    warranty["installation_date"] = warranty.get("installation_date") or ""
    warranty["warranty_years"] = (
        warranty.get("warranty_years")
        if warranty.get("warranty_years") is not None
        else 5
    )
    warranty["expiry_date"] = expiry_raw or ""
    warranty["free_washes_total"] = (
        warranty.get("free_washes_total")
        if warranty.get("free_washes_total") is not None
        else 0
    )
    warranty["wash_valid_till"] = warranty.get("wash_valid_till") or None
    warranty["wash_schedule"] = (
        warranty.get("wash_schedule")
        if warranty.get("wash_schedule") in ("weekly", "flexible")
        else "flexible"
    )
    warranty["washes"] = warranty.get("washes") or []
    warranty["qr_code"] = warranty.get("qr_code") or ""
    warranty["created_at"] = warranty.get("created_at") or ""
    warranty["created_by"] = warranty.get("created_by") or ""
    if include_images:
        warranty["images"] = warranty.get("images") or []
    return warranty

IST = timezone(timedelta(hours=5, minutes=30))

def _to_ist_date(value: Optional[str]) -> Optional[date]:
    """Convert an ISO timestamp or YYYY-MM-DD string to an Asia/Kolkata calendar date."""
    if not value:
        return None
    s = str(value).strip()
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        return date.fromisoformat(s)
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.astimezone(IST).date()

def _format_short_date(d: date) -> str:
    return f"{d.day} {d.strftime('%b')}"

def _is_wash_validity_expired(wash_valid_till: Optional[str], now_utc: Optional[datetime] = None) -> bool:
    """Return True if wash_valid_till is set and today (Asia/Kolkata) is past that date."""
    if not wash_valid_till:
        return False
    valid_till_date = _to_ist_date(wash_valid_till)
    if not valid_till_date:
        return False
    today_ist = (now_utc or datetime.now(timezone.utc)).astimezone(IST).date()
    return today_ist > valid_till_date

def _get_weekly_window(warranty: dict, now_utc: Optional[datetime] = None) -> tuple[int, Optional[date], int]:
    """Return (current_week_number, install_date_ist, total_weeks) using Asia/Kolkata dates."""
    install_date = _to_ist_date(warranty.get("installation_date"))
    total = int(warranty.get("free_washes_total") or 0)
    if not install_date:
        return 1, None, total
    today_ist = (now_utc or datetime.now(timezone.utc)).astimezone(IST).date()
    days_since = (today_ist - install_date).days
    current_week = 0 if days_since < 0 else (days_since // 7) + 1
    return current_week, install_date, total

def _wash_belongs_to_week(wash: dict, target_week: int, install_date: Optional[date]) -> bool:
    if not isinstance(wash, dict):
        return False
    wn = wash.get("week_number")
    if wn is not None:
        return int(wn) == target_week
    if install_date and wash.get("date"):
        try:
            w_date = _to_ist_date(wash["date"])
            if w_date:
                return ((w_date - install_date).days // 7) + 1 == target_week
        except ValueError:
            return False
    return False

def _build_atomic_wash_filter(
    warranty_id: str,
    cutoff_iso: Optional[str] = None,
    week_number: Optional[int] = None,
) -> dict:
    """MongoDB filter ensuring washes < free_washes_total, optional 10m guard, and optional week guard."""
    filt = {
        "id": warranty_id,
        "free_washes_total": {"$gt": 0},
        "$expr": {
            "$lt": [
                {"$size": {"$ifNull": ["$washes", []]}},
                "$free_washes_total",
            ]
        },
    }
    and_clauses = []
    if cutoff_iso:
        and_clauses.append({"washes": {"$not": {"$elemMatch": {"date": {"$gt": cutoff_iso}}}}})
    if week_number is not None:
        and_clauses.append({"washes": {"$not": {"$elemMatch": {"week_number": week_number}}}})
    if and_clauses:
        filt["$and"] = and_clauses
    return filt

def _was_last_wash_recent(
    washes: Optional[List[dict]], now: datetime, window_minutes: int = 10
) -> bool:
    """Return True if the latest wash entry was recorded less than window_minutes ago."""
    if not washes:
        return False
    last_entry = washes[-1]
    last_date_str = last_entry.get("date") if isinstance(last_entry, dict) else None
    if not last_date_str:
        return False
    try:
        last_dt = datetime.fromisoformat(last_date_str.replace("Z", "+00:00"))
        if last_dt.tzinfo is None:
            last_dt = last_dt.replace(tzinfo=timezone.utc)
        return (now - last_dt) < timedelta(minutes=window_minutes)
    except ValueError:
        return False

def _get_done_by_label(done_by: Optional[str]) -> str:
    """Map stored done_by value to a safe public label without leaking staff identity."""
    if done_by == "Customer scan":
        return "Customer scan"
    return "Staff"

_public_wash_rate_buckets: dict = defaultdict(deque)

def _get_client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    return request.client.host if request.client else "unknown"

def _enforce_public_wash_rate_limit(
    client_ip: str, warranty_code: str, limit: int = 5, window_seconds: int = 60
) -> None:
    """Enforce in-memory sliding window rate limit per (IP, warranty_code)."""
    key = (client_ip, warranty_code)
    now_ts = time.monotonic()
    bucket = _public_wash_rate_buckets[key]
    while bucket and now_ts - bucket[0] >= window_seconds:
        bucket.popleft()
    if len(bucket) >= limit:
        raise HTTPException(
            status_code=429,
            detail="Too many wash attempts. Please wait a minute and try again.",
        )
    bucket.append(now_ts)

def _build_wash_summary(warranty: dict) -> WashSummaryResponse:
    total = int(warranty.get("free_washes_total") or 0)
    washes = warranty.get("washes") or []
    sanitized = [
        PublicWashEntry(
            date=w["date"],
            done_by_label=_get_done_by_label(w.get("done_by")),
            week_number=w.get("week_number"),
        )
        for w in washes
        if isinstance(w, dict) and w.get("date")
    ]
    used = len(sanitized)
    schedule = (
        warranty.get("wash_schedule")
        if warranty.get("wash_schedule") in ("weekly", "flexible")
        else "flexible"
    )
    return WashSummaryResponse(
        warranty_id=warranty["id"],
        free_washes_total=total,
        washes_used=used,
        washes_remaining=max(0, total - used),
        wash_valid_till=warranty.get("wash_valid_till"),
        wash_schedule=schedule,
        washes=sanitized,
    )

def _to_public_warranty(warranty: dict) -> PublicWarrantyResponse:
    """Project warranty document into non-sensitive public verification response."""
    _normalize_warranty_doc(warranty)
    public_washes = [
        PublicWashEntry(
            date=w["date"],
            done_by_label=_get_done_by_label(w.get("done_by")),
            week_number=w.get("week_number"),
        )
        for w in warranty["washes"]
        if isinstance(w, dict) and w.get("date")
    ]
    return PublicWarrantyResponse(
        id=warranty["id"],
        warranty_code=warranty["warranty_code"],
        customer_name=warranty.get("customer_name") or "-",
        service_type=warranty.get("service_type") or "N/A",
        vehicle_type=warranty.get("vehicle_type") or "N/A",
        vehicle_make=warranty.get("vehicle_make") or "-",
        vehicle_model=warranty.get("vehicle_model") or "-",
        vehicle_year=warranty.get("vehicle_year") or "-",
        vehicle_color=warranty.get("vehicle_color"),
        ppf_product=warranty.get("ppf_product") or "-",
        ppf_thickness=warranty.get("ppf_thickness") or "N/A",
        material=warranty.get("material") or "-",
        ppf_coverage=warranty.get("ppf_coverage") if warranty.get("ppf_coverage") else "N/A",
        installation_date=warranty.get("installation_date") or "",
        warranty_years=warranty.get("warranty_years") if warranty.get("warranty_years") is not None else 5,
        free_washes_total=warranty.get("free_washes_total") or 0,
        wash_valid_till=warranty.get("wash_valid_till"),
        wash_schedule=warranty.get("wash_schedule") or "flexible",
        washes=public_washes,
        expiry_date=warranty.get("expiry_date") or "",
        status=warranty["status"],
        created_at=warranty.get("created_at") or "",
    )

# ============== AUTH ROUTES ==============

@api_router.post("/auth/register", response_model=TokenResponse)
async def register(user_data: UserCreate):
    # Check if user exists
    existing_user = await db.users.find_one({"email": user_data.email})
    if existing_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    # Create user
    user_id = str(uuid.uuid4())
    hashed_password = get_password_hash(user_data.password)
    
    user_doc = {
        "id": user_id,
        "email": user_data.email,
        "name": user_data.name,
        "password": hashed_password,
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.users.insert_one(user_doc)
    
    # Generate token
    access_token = create_access_token(
        data={"sub": user_id},
        expires_delta=timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    
    return TokenResponse(
        access_token=access_token,
        user=UserResponse(
            id=user_id,
            email=user_data.email,
            name=user_data.name,
            created_at=user_doc["created_at"]
        )
    )

@api_router.post("/auth/login", response_model=TokenResponse)
async def login(credentials: UserLogin):
    user = await db.users.find_one({"email": credentials.email}, {"_id": 0})
    if not user or not verify_password(credentials.password, user["password"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    
    access_token = create_access_token(
        data={"sub": user["id"]},
        expires_delta=timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    
    return TokenResponse(
        access_token=access_token,
        user=UserResponse(
            id=user["id"],
            email=user["email"],
            name=user["name"],
            created_at=user["created_at"]
        )
    )

@api_router.get("/auth/me", response_model=UserResponse)
async def get_me(current_user: dict = Depends(get_current_user)):
    return UserResponse(
        id=current_user["id"],
        email=current_user["email"],
        name=current_user["name"],
        created_at=current_user["created_at"]
    )

@api_router.post("/auth/forgot-password")
async def forgot_password(request: ForgotPasswordRequest):
    generic_response = {
        "message": "If an account with that email exists, a password reset link has been sent."
    }
    
    user = await db.users.find_one({"email": request.email})
    if not user:
        return generic_response
    
    # Generate secure reset token
    reset_token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    
    # Store token in database
    token_doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "email": user["email"],
        "token": reset_token,
        "expires_at": expires_at,
        "used": False,
        "created_at": datetime.now(timezone.utc).isoformat()
    }
    await db.password_resets.insert_one(token_doc)
    
    # Send email if Resend is configured
    resend_key = os.environ.get('RESEND_API_KEY')
    sender_email = os.environ.get('SENDER_EMAIL')
    
    if resend_key and sender_email:
        try:
            import resend
            resend.api_key = resend_key
            
            frontend_url = os.environ.get('FRONTEND_URL', 'http://localhost:3000')
            reset_url = f"{frontend_url}/reset-password/{reset_token}"
            
            html_content = f"""
            <html>
            <body style="font-family: Arial, sans-serif; background-color: #050505; color: #fff; padding: 40px;">
                <div style="max-width: 600px; margin: 0 auto; background-color: #0A0A0A; padding: 40px; border: 1px solid #27272A;">
                    <h1 style="color: #E53935; text-align: center;">D-FENCE</h1>
                    <p style="color: #A1A1AA; text-align: center; margin-bottom: 30px;">by Wheelspa Private Limited</p>
                    
                    <h2 style="color: #fff;">Password Reset Request</h2>
                    
                    <p>Dear {user.get('name', 'User')},</p>
                    
                    <p>We received a request to reset your D-Fence Warranty System password. Click the button below to set a new password:</p>
                    
                    <div style="text-align: center; margin: 30px 0;">
                        <a href="{reset_url}" style="background-color: #E53935; color: #ffffff; padding: 14px 28px; text-decoration: none; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; display: inline-block;">Reset Password</a>
                    </div>
                    
                    <p style="color: #A1A1AA; font-size: 14px;">Or copy and paste this link into your browser:</p>
                    <p style="word-break: break-all;"><a href="{reset_url}" style="color: #00F0FF;">{reset_url}</a></p>
                    
                    <p style="margin-top: 30px; color: #71717A; font-size: 12px;">
                        This link will expire in 1 hour. If you did not request a password reset, you can safely ignore this email.
                    </p>
                </div>
            </body>
            </html>
            """
            
            params: resend.Emails.SendParams = {
                "from": sender_email,
                "to": [user["email"]],
                "subject": "D-Fence Password Reset Request",
                "html": html_content,
            }
            
            resend.Emails.send(params)
        except Exception as e:
            logger.error(f"Failed to send password reset email: {str(e)}")
    
    return generic_response

@api_router.post("/auth/reset-password")
async def reset_password(request: ResetPasswordRequest):
    if not request.new_password or len(request.new_password.strip()) == 0:
        raise HTTPException(status_code=400, detail="Password cannot be empty")
        
    reset_record = await db.password_resets.find_one({"token": request.token, "used": False})
    if not reset_record:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")
        
    expires_at = datetime.fromisoformat(reset_record["expires_at"].replace('Z', '+00:00'))
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
        
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Reset token has expired")
        
    # Hash new password and update user
    hashed_password = get_password_hash(request.new_password)
    await db.users.update_one(
        {"id": reset_record["user_id"]},
        {"$set": {"password": hashed_password}}
    )
    
    # Mark token as used
    await db.password_resets.update_one(
        {"id": reset_record["id"]},
        {"$set": {"used": True}}
    )
    
    return {"message": "Password updated successfully. You can now log in with your new password."}

# ============== WARRANTY ROUTES ==============

@api_router.post("/warranties", response_model=WarrantyResponse)
async def create_warranty(warranty_data: WarrantyCreate, current_user: dict = Depends(get_current_user)):
    warranty_id = str(uuid.uuid4())
    warranty_code = generate_warranty_code()
    
    # Ensure unique warranty code
    while await db.warranties.find_one({"warranty_code": warranty_code}):
        warranty_code = generate_warranty_code()
    
    install_input = (warranty_data.installation_date or "").strip()
    wash_valid_input = (warranty_data.wash_valid_till or "").strip()
    warranty_years = warranty_data.warranty_years if warranty_data.warranty_years is not None else 5

    try:
        if install_input:
            normalized_installation_date = normalize_calendar_date_iso(install_input)
        else:
            normalized_installation_date = normalize_calendar_date_iso(datetime.now(IST).date().isoformat())
        normalized_wash_valid_till = (
            normalize_calendar_date_iso(wash_valid_input) if wash_valid_input else None
        )
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format")

    expiry_date = calculate_expiry_date(normalized_installation_date, warranty_years)
    status = get_warranty_status(expiry_date)
    
    # Generate QR code with verification URL
    verification_url = f"{os.environ.get('FRONTEND_URL', 'http://localhost:3000')}/verify/{warranty_code}"
    qr_code = generate_qr_code(verification_url)
    validated_images = validate_warranty_images(warranty_data.images)

    free_washes_total = (
        warranty_data.free_washes_total
        if warranty_data.free_washes_total is not None
        else 0
    )
    wash_schedule = (
        warranty_data.wash_schedule
        if warranty_data.wash_schedule in ("weekly", "flexible")
        else "flexible"
    )
    ppf_coverage = warranty_data.ppf_coverage if warranty_data.ppf_coverage is not None else []
    
    warranty_doc = {
        "id": warranty_id,
        "warranty_code": warranty_code,
        "customer_name": warranty_data.customer_name or "",
        "customer_email": warranty_data.customer_email or "",
        "customer_phone": warranty_data.customer_phone or "",
        "service_type": warranty_data.service_type or "",
        "vehicle_type": warranty_data.vehicle_type or "",
        "vehicle_make": warranty_data.vehicle_make or "",
        "vehicle_model": warranty_data.vehicle_model or "",
        "vehicle_year": warranty_data.vehicle_year or "",
        "vehicle_vin": warranty_data.vehicle_vin or None,
        "vehicle_color": warranty_data.vehicle_color or None,
        "ppf_product": warranty_data.ppf_product or "",
        "ppf_thickness": warranty_data.ppf_thickness or "",
        "material": warranty_data.material or "",
        "ppf_coverage": ppf_coverage,
        "installation_date": normalized_installation_date,
        "warranty_years": warranty_years,
        "free_washes_total": free_washes_total,
        "wash_valid_till": normalized_wash_valid_till,
        "wash_schedule": wash_schedule,
        "washes": [],
        "expiry_date": expiry_date,
        "status": status,
        "qr_code": qr_code,
        "images": validated_images,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "created_by": current_user["id"]
    }
    
    await db.warranties.insert_one(warranty_doc)
    
    return WarrantyResponse(**{k: v for k, v in warranty_doc.items() if k != "_id"})

@api_router.get("/warranties", response_model=List[WarrantyResponse])
async def get_warranties(
    search: Optional[str] = None,
    status_filter: Optional[str] = None,
    current_user: dict = Depends(get_current_user)
):
    query = {}
    
    if search:
        query["$or"] = [
            {"customer_name": {"$regex": search, "$options": "i"}},
            {"warranty_code": {"$regex": search, "$options": "i"}},
            {"vehicle_make": {"$regex": search, "$options": "i"}},
            {"vehicle_model": {"$regex": search, "$options": "i"}},
            {"customer_email": {"$regex": search, "$options": "i"}}
        ]
    
    if status_filter and status_filter != "all":
        query["status"] = status_filter
    
    warranties = await db.warranties.find(query, {"_id": 0, "images": 0}).sort("created_at", -1).to_list(1000)
    
    # Update status and legacy defaults for each warranty
    for warranty in warranties:
        _normalize_warranty_doc(warranty)
    
    return [WarrantyResponse(**w) for w in warranties]

@api_router.get("/warranties/{warranty_id}", response_model=WarrantyResponse)
async def get_warranty(warranty_id: str, current_user: dict = Depends(get_current_user)):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0})
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")
    
    _normalize_warranty_doc(warranty, include_images=True)
    return WarrantyResponse(**warranty)

@api_router.delete("/warranties/{warranty_id}")
async def delete_warranty(warranty_id: str, current_user: dict = Depends(get_current_user)):
    result = await db.warranties.delete_one({"id": warranty_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Warranty not found")
    return {"message": "Warranty deleted successfully"}

async def _record_wash_for_warranty(
    warranty: Optional[dict],
    done_by: str,
    now_utc: Optional[datetime] = None,
) -> WashSummaryResponse:
    """Validate eligibility, weekly/10-minute guards, and atomically record one wash."""
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")

    now = now_utc or datetime.now(timezone.utc)
    if _is_wash_validity_expired(warranty.get("wash_valid_till"), now):
        raise HTTPException(status_code=400, detail="Wash validity has expired")

    total = int(warranty.get("free_washes_total") or 0)
    washes = warranty.get("washes") or []
    used = len(washes)
    if total <= 0 or used >= total:
        raise HTTPException(status_code=400, detail="No free washes remaining")

    schedule = warranty.get("wash_schedule") if warranty.get("wash_schedule") in ("weekly", "flexible") else "flexible"
    week_number: Optional[int] = None
    next_open_msg: Optional[str] = None

    if schedule == "weekly":
        current_week, install_date, _ = _get_weekly_window(warranty, now)
        if current_week <= 0 and install_date:
            raise HTTPException(
                status_code=400,
                detail=f"Wash schedule starts on {_format_short_date(install_date)}",
            )
        if current_week > total:
            raise HTTPException(status_code=400, detail="No more wash weeks remaining")
        if install_date and current_week < total:
            next_open_date = install_date + timedelta(days=7 * current_week)
            next_open_msg = f"This week's wash is already done. Next wash opens on {_format_short_date(next_open_date)}"
        else:
            next_open_msg = "This week's wash is already done. No more wash weeks remaining"
        if any(_wash_belongs_to_week(w, current_week, install_date) for w in washes):
            raise HTTPException(status_code=409, detail=next_open_msg)
        week_number = current_week

    if _was_last_wash_recent(washes, now):
        raise HTTPException(status_code=409, detail="A wash was already recorded a few minutes ago")

    cutoff_iso = (now - timedelta(minutes=10)).isoformat()
    wash_entry = {
        "date": now.isoformat(),
        "done_by": done_by,
        "week_number": week_number,
    }
    updated = await db.warranties.find_one_and_update(
        _build_atomic_wash_filter(warranty["id"], cutoff_iso=cutoff_iso, week_number=week_number),
        {"$push": {"washes": wash_entry}},
        projection={"_id": 0, "images": 0},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        latest = await db.warranties.find_one({"id": warranty["id"]}, {"_id": 0, "images": 0})
        if latest:
            latest_washes = latest.get("washes") or []
            if week_number is not None and any(
                _wash_belongs_to_week(w, week_number, _to_ist_date(latest.get("installation_date")))
                for w in latest_washes
            ):
                raise HTTPException(
                    status_code=409,
                    detail=next_open_msg or "This week's wash is already done.",
                )
            if _was_last_wash_recent(latest_washes, now):
                raise HTTPException(status_code=409, detail="A wash was already recorded a few minutes ago")
        raise HTTPException(status_code=400, detail="No free washes remaining")

    return _build_wash_summary(updated)

@api_router.post("/warranties/{warranty_id}/washes", response_model=WashSummaryResponse)
async def record_free_wash(warranty_id: str, current_user: dict = Depends(get_current_user)):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0, "images": 0})
    done_by = current_user.get("name") or current_user.get("email") or current_user["id"]
    return await _record_wash_for_warranty(warranty, done_by)

@api_router.delete("/warranties/{warranty_id}/washes/last", response_model=WashSummaryResponse)
async def undo_last_free_wash(warranty_id: str, current_user: dict = Depends(get_current_user)):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0, "images": 0})
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")

    if not (warranty.get("washes") or []):
        raise HTTPException(status_code=400, detail="No washes to undo")

    updated = await db.warranties.find_one_and_update(
        {"id": warranty_id, "washes.0": {"$exists": True}},
        {"$pop": {"washes": 1}},
        projection={"_id": 0, "images": 0},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise HTTPException(status_code=400, detail="No washes to undo")

    return _build_wash_summary(updated)

# ============== PUBLIC VERIFICATION ROUTE ==============

@api_router.get("/verify/{warranty_code}", response_model=WarrantyVerifyResponse)
async def verify_warranty(warranty_code: str):
    warranty = await db.warranties.find_one(
        {"warranty_code": warranty_code},
        {"_id": 0, "images": 0, "customer_email": 0, "customer_phone": 0},
    )
    
    if not warranty:
        return WarrantyVerifyResponse(
            is_valid=False,
            warranty=None,
            message="Warranty not found. Please check the warranty code."
        )
    
    public_warranty = _to_public_warranty(warranty)
    
    if public_warranty.status == "expired":
        return WarrantyVerifyResponse(
            is_valid=False,
            warranty=public_warranty,
            message="This warranty has expired."
        )
    
    return WarrantyVerifyResponse(
        is_valid=True,
        warranty=public_warranty,
        message="Warranty is valid and active."
    )

@api_router.post("/verify/{warranty_code}/wash", response_model=WashSummaryResponse)
async def public_record_free_wash(
    warranty_code: str,
    request: Request,
    current_user: Optional[dict] = Depends(get_optional_current_user),
):
    _enforce_public_wash_rate_limit(_get_client_ip(request), warranty_code)
    warranty = await db.warranties.find_one(
        {"warranty_code": warranty_code},
        {"_id": 0, "images": 0, "customer_email": 0, "customer_phone": 0},
    )
    done_by = (
        (current_user.get("name") or current_user.get("email") or current_user["id"])
        if current_user
        else "Customer scan"
    )
    return await _record_wash_for_warranty(warranty, done_by)

# ============== PDF GENERATION ==============

LOGO_ASSET_PATH = ROOT_DIR / "assets" / "dfence_logo.png"
FOOTER_TEXT = "This certificate is issued by D-Fence, a division of Wheelspa Private Limited"

def _load_logo_reader():
    """Safely load the transparent D-Fence logo PNG for PDF header/watermark use."""
    try:
        if not LOGO_ASSET_PATH.is_file():
            return None
        from reportlab.lib.utils import ImageReader
        reader = ImageReader(str(LOGO_ASSET_PATH))
        img_w, img_h = reader.getSize()
        if img_w <= 0 or img_h <= 0:
            return None
        return reader, img_w, img_h
    except Exception as exc:
        logger.warning(f"Could not load logo asset '{LOGO_ASSET_PATH}': {exc}")
        return None

def _draw_logo_watermark(p: canvas.Canvas, width: float, height: float, logo_info) -> None:
    """Draw faint centered logo watermark behind page content."""
    if not logo_info:
        return
    reader, img_w, img_h = logo_info
    wm_w = width * 0.60
    wm_h = wm_w * (img_h / img_w)
    wm_x = (width - wm_w) / 2
    wm_y = (height - wm_h) / 2
    try:
        p.saveState()
        p.setFillAlpha(0.07)
        p.setStrokeAlpha(0.07)
        p.drawImage(reader, wm_x, wm_y, width=wm_w, height=wm_h, mask="auto")
    except Exception as exc:
        logger.warning(f"Failed to draw logo watermark: {exc}")
    finally:
        p.setFillAlpha(1)
        p.setStrokeAlpha(1)
        p.restoreState()

def _draw_pdf_page_frame(p: canvas.Canvas, width: float, height: float, logo_info=None) -> None:
    """Draw the shared dark background, watermark, gold border, and footer."""
    p.setFillColor(HexColor("#050505"))
    p.rect(0, 0, width, height, fill=1)

    _draw_logo_watermark(p, width, height, logo_info)

    p.setStrokeColor(HexColor("#B8860B"))
    p.setLineWidth(3)
    p.rect(20, 20, width - 40, height - 40, stroke=1, fill=0)

    p.setFillColor(HexColor("#52525B"))
    p.setFont("Helvetica", 8)
    p.drawCentredString(width / 2, 38, FOOTER_TEXT)

def _decode_warranty_images(raw_images: Optional[List[str]]):
    """Decode base64 data URLs into ReportLab ImageReaders, skipping invalid entries."""
    if not raw_images:
        return []
    from reportlab.lib.utils import ImageReader

    decoded = []
    for idx, img_str in enumerate(raw_images):
        try:
            if not isinstance(img_str, str) or not img_str.strip():
                continue
            b64_part = img_str.split(",", 1)[1] if img_str.startswith("data:") and "," in img_str else img_str
            img_bytes = base64.b64decode(b64_part.strip())
            reader = ImageReader(BytesIO(img_bytes))
            img_w, img_h = reader.getSize()
            if img_w <= 0 or img_h <= 0:
                continue
            decoded.append((reader, img_w, img_h))
        except Exception as exc:
            logger.warning(f"Skipping invalid warranty image at index {idx}: {exc}")
    return decoded

def build_warranty_pdf_bytes(warranty: dict) -> BytesIO:
    """Build the warranty certificate PDF (page 1 + optional photo pages) in memory."""
    from reportlab.lib.utils import ImageReader, simpleSplit

    buffer = BytesIO()
    p = canvas.Canvas(buffer, pagesize=A4)
    width, height = A4
    logo_info = _load_logo_reader()

    # Page 1 frame (dark background, faint watermark, gold border, footer)
    _draw_pdf_page_frame(p, width, height, logo_info)

    # Header: small logo + D-FENCE + Wheelspa subtitle
    if logo_info:
        logo_reader, logo_w, logo_h = logo_info
        header_logo_h = 46
        header_logo_w = header_logo_h * (logo_w / logo_h)
        p.drawImage(
            logo_reader,
            (width - header_logo_w) / 2,
            height - 78,
            width=header_logo_w,
            height=header_logo_h,
            mask="auto",
        )
        title_y = height - 98
    else:
        title_y = height - 76

    p.setFillColor(HexColor("#E53935"))
    p.setFont("Helvetica-Bold", 24)
    p.drawCentredString(width / 2, title_y, "D-FENCE")

    p.setFillColor(HexColor("#A1A1AA"))
    p.setFont("Helvetica", 10)
    p.drawCentredString(width / 2, title_y - 15, "by Wheelspa Private Limited")

    # Thin gold divider line
    divider_y = title_y - 27
    p.setStrokeColor(HexColor("#B8860B"))
    p.setLineWidth(1)
    p.line(55, divider_y, width - 55, divider_y)

    # Certificate title, number & issue date
    cert_title_y = divider_y - 24
    p.setFillColor(white)
    p.setFont("Helvetica-Bold", 18)
    p.drawCentredString(width / 2, cert_title_y, "WARRANTY CERTIFICATE")

    cert_meta_y = cert_title_y - 19
    p.setFillColor(HexColor("#E53935"))
    p.setFont("Helvetica-Bold", 11)
    p.drawCentredString(width / 2, cert_meta_y, f"Certificate No: {warranty['warranty_code']}")

    issue_date = str(warranty.get("created_at") or "")[:10] or "N/A"
    p.setFillColor(HexColor("#A1A1AA"))
    p.setFont("Helvetica", 9.5)
    p.drawCentredString(width / 2, cert_meta_y - 14, f"Issue Date: {issue_date}")

    # Detail sections
    left_margin = 55
    right_margin = width - 55
    value_x = left_margin + 125
    y_pos = cert_meta_y - 38

    def draw_section(heading: str, color_hex: str, rows: list, max_val_width: float = 340) -> None:
        nonlocal y_pos
        p.setFillColor(HexColor(color_hex))
        p.setFont("Helvetica-Bold", 12)
        p.drawString(left_margin, y_pos, heading)

        p.setStrokeColor(HexColor(color_hex))
        p.setLineWidth(0.75)
        p.line(left_margin, y_pos - 5, right_margin, y_pos - 5)

        y_pos -= 20
        for label, value in rows:
            p.setFillColor(HexColor("#A1A1AA"))
            p.setFont("Helvetica", 10)
            p.drawString(left_margin, y_pos, label)

            p.setFillColor(white)
            p.setFont("Helvetica-Bold", 10)
            lines = simpleSplit(str(value), "Helvetica-Bold", 10, max_val_width) or [""]
            for line in lines:
                p.drawString(value_x, y_pos, line)
                y_pos -= 13
            y_pos -= 3

    customer_rows = [
        ("Customer Name:", warranty.get("customer_name") or "-"),
        ("Email:", warranty.get("customer_email") or "-"),
        ("Phone:", warranty.get("customer_phone") or "-"),
    ]
    draw_section("CUSTOMER DETAILS", "#E53935", customer_rows)

    y_pos -= 10
    vehicle_rows = [
        ("Type:", warranty.get("vehicle_type") or "N/A"),
        ("Make:", warranty.get("vehicle_make") or "-"),
        ("Model:", warranty.get("vehicle_model") or "-"),
        ("Year:", warranty.get("vehicle_year") or "-"),
        ("VIN:", warranty.get("vehicle_vin") or "N/A"),
        ("Color:", warranty.get("vehicle_color") or "N/A"),
    ]
    draw_section("VEHICLE DETAILS", "#B8860B", vehicle_rows)

    y_pos -= 10
    install_display = str(warranty.get("installation_date") or "")[:10] or "N/A"
    expiry_display = str(warranty.get("expiry_date") or "")[:10] or "N/A"
    years_val = warranty.get("warranty_years")
    years_display = f"{years_val} Years" if years_val is not None else "N/A"
    ppf_rows = [
        ("Service Type:", warranty.get("service_type") or "N/A"),
        ("Product Brand:", warranty.get("ppf_product") or "-"),
        ("Film Thickness:", warranty.get("ppf_thickness") or "N/A"),
        ("Material:", warranty.get("material") or "-"),
        ("Coverage:", format_coverage(warranty.get("ppf_coverage"))),
        ("Installation Date:", install_display),
        ("Warranty Period:", years_display),
        ("Expiry Date:", expiry_display),
    ]
    draw_section("PROTECTION DETAILS", "#10B981", ppf_rows, max_val_width=230)

    # Bottom area: Authorized Signatory on left, QR Code on right
    p.setStrokeColor(HexColor("#A1A1AA"))
    p.setLineWidth(0.8)
    p.line(left_margin, 88, left_margin + 170, 88)
    p.setFillColor(HexColor("#A1A1AA"))
    p.setFont("Helvetica", 9)
    p.drawCentredString(left_margin + 85, 74, "Authorized Signatory")

    if warranty.get("qr_code"):
        try:
            qr_img_data = base64.b64decode(warranty["qr_code"])
            qr_img = BytesIO(qr_img_data)
            qr_reader = ImageReader(qr_img)
            qr_size = 100
            qr_x = right_margin - qr_size
            p.drawImage(qr_reader, qr_x, 76, width=qr_size, height=qr_size)

            p.setFillColor(HexColor("#A1A1AA"))
            p.setFont("Helvetica", 8)
            p.drawCentredString(qr_x + qr_size / 2, 64, "Scan to verify")
        except Exception as exc:
            logger.warning(f"Failed to draw QR code in PDF: {exc}")

    p.showPage()

    # Optional Vehicle Photos page(s)
    decoded_images = _decode_warranty_images(warranty.get("images"))
    if decoded_images:
        cols = 2
        rows = 3
        photos_per_page = cols * rows
        margin_x = 50
        col_gap = 20
        row_gap = 20
        cell_pad = 6
        grid_top = height - 115
        grid_bottom = 65
        cell_width = (width - 2 * margin_x - (cols - 1) * col_gap) / cols
        cell_height = (grid_top - grid_bottom - (rows - 1) * row_gap) / rows

        for start in range(0, len(decoded_images), photos_per_page):
            _draw_pdf_page_frame(p, width, height, logo_info)

            p.setFillColor(HexColor("#B8860B"))
            p.setFont("Helvetica-Bold", 14)
            p.drawString(margin_x, height - 65, "VEHICLE PHOTOS")

            p.setFillColor(HexColor("#A1A1AA"))
            p.setFont("Helvetica", 11)
            p.drawString(margin_x, height - 85, f"Certificate No: {warranty['warranty_code']}")

            page_images = decoded_images[start:start + photos_per_page]
            for idx, (img_reader, img_w, img_h) in enumerate(page_images):
                col = idx % cols
                row = idx // cols
                cell_x = margin_x + col * (cell_width + col_gap)
                cell_y = grid_top - (row + 1) * cell_height - row * row_gap

                p.setStrokeColor(HexColor("#27272A"))
                p.setLineWidth(1)
                p.rect(cell_x, cell_y, cell_width, cell_height, stroke=1, fill=0)

                avail_w = cell_width - 2 * cell_pad
                avail_h = cell_height - 2 * cell_pad
                scale = min(avail_w / img_w, avail_h / img_h)
                draw_w = img_w * scale
                draw_h = img_h * scale
                draw_x = cell_x + (cell_width - draw_w) / 2
                draw_y = cell_y + (cell_height - draw_h) / 2

                try:
                    p.drawImage(img_reader, draw_x, draw_y, width=draw_w, height=draw_h)
                except Exception as exc:
                    logger.warning(f"Failed drawing warranty photo {start + idx}: {exc}")

            p.showPage()

    p.save()
    buffer.seek(0)
    return buffer

@api_router.get("/warranties/{warranty_id}/pdf")
async def generate_warranty_pdf(warranty_id: str):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0})
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")
    
    buffer = build_warranty_pdf_bytes(warranty)
    
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename=warranty-{warranty['warranty_code']}.pdf"
        }
    )

def build_qr_sticker_pdf_bytes(warranty: dict) -> BytesIO:
    """Build a 70mm x 90mm printable white-background QR sticker PDF."""
    from reportlab.lib.utils import ImageReader

    sticker_w = 70 * mm
    sticker_h = 90 * mm
    buffer = BytesIO()
    p = canvas.Canvas(buffer, pagesize=(sticker_w, sticker_h))

    # White background
    p.setFillColor(white)
    p.rect(0, 0, sticker_w, sticker_h, fill=1, stroke=0)

    # Top logo (skip safely if missing)
    logo_info = _load_logo_reader()
    if logo_info:
        logo_reader, logo_w, logo_h = logo_info
        draw_logo_h = 11 * mm
        draw_logo_w = draw_logo_h * (logo_w / logo_h)
        p.drawImage(
            logo_reader,
            (sticker_w - draw_logo_w) / 2,
            sticker_h - 4.5 * mm - draw_logo_h,
            width=draw_logo_w,
            height=draw_logo_h,
            mask="auto",
        )
        heading_y = sticker_h - 19 * mm
    else:
        heading_y = sticker_h - 11 * mm

    p.setFillColor(black)
    p.setFont("Helvetica-Bold", 7.5)
    p.drawCentredString(sticker_w / 2, heading_y, "WARRANTY VERIFICATION")

    # Fresh high-res QR code (ERROR_CORRECT_H, box_size=10, border=4)
    verification_url = f"{os.environ.get('FRONTEND_URL', 'http://localhost:3000')}/verify/{warranty['warranty_code']}"
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=10,
        border=4,
    )
    qr.add_data(verification_url)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="black", back_color="white")
    qr_buf = BytesIO()
    qr_img.save(qr_buf, format="PNG")
    qr_buf.seek(0)
    qr_reader = ImageReader(qr_buf)

    qr_size = 50 * mm
    qr_x = (sticker_w - qr_size) / 2
    qr_y = heading_y - 2.5 * mm - qr_size
    p.drawImage(qr_reader, qr_x, qr_y, width=qr_size, height=qr_size)

    p.setFillColor(black)
    p.setFont("Helvetica-Bold", 10)
    p.drawCentredString(sticker_w / 2, 11.5 * mm, warranty["warranty_code"])

    p.setFont("Helvetica", 6.5)
    p.drawCentredString(sticker_w / 2, 6.5 * mm, "Scan to verify warranty & free washes")

    p.showPage()
    p.save()
    buffer.seek(0)
    return buffer

@api_router.get("/warranties/{warranty_id}/qr-sticker")
async def generate_warranty_qr_sticker(warranty_id: str, current_user: dict = Depends(get_current_user)):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0, "images": 0})
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")

    buffer = build_qr_sticker_pdf_bytes(warranty)

    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename=qr-sticker-{warranty['warranty_code']}.pdf"
        }
    )

# ============== DASHBOARD STATS ==============

@api_router.get("/dashboard/stats", response_model=DashboardStats)
async def get_dashboard_stats(current_user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    
    # Get all warranties
    warranties = await db.warranties.find({}, {"_id": 0, "expiry_date": 1, "created_at": 1}).to_list(10000)
    
    total = len(warranties)
    active = 0
    expiring_soon = 0
    expired = 0
    
    for w in warranties:
        status = get_warranty_status(w.get("expiry_date"))
        if status == "active":
            active += 1
        elif status == "expiring_soon":
            expiring_soon += 1
        else:
            expired += 1
    
    # Monthly data for last 6 months
    monthly_data = []
    for i in range(5, -1, -1):
        month_start = (now.replace(day=1) - timedelta(days=i*30)).replace(day=1)
        month_end = (month_start + timedelta(days=32)).replace(day=1)
        
        count = sum(1 for w in warranties 
                   if w.get("created_at") and month_start.isoformat() <= str(w["created_at"]) < month_end.isoformat())
        
        monthly_data.append({
            "month": month_start.strftime("%b"),
            "count": count
        })
    
    return DashboardStats(
        total_warranties=total,
        active_warranties=active,
        expiring_soon=expiring_soon,
        expired_warranties=expired,
        monthly_data=monthly_data
    )

# ============== EMAIL SENDING ==============

@api_router.post("/warranties/{warranty_id}/send-email")
async def send_warranty_email(warranty_id: str, current_user: dict = Depends(get_current_user)):
    warranty = await db.warranties.find_one({"id": warranty_id}, {"_id": 0})
    if not warranty:
        raise HTTPException(status_code=404, detail="Warranty not found")

    customer_email = (warranty.get("customer_email") or "").strip()
    if not customer_email:
        return {
            "message": "Cannot send email: this warranty does not have a customer email address.",
            "status": "skipped"
        }
    
    resend_key = os.environ.get('RESEND_API_KEY')
    sender_email = os.environ.get('SENDER_EMAIL')
    
    if not resend_key or not sender_email:
        # Return success with mock message if Resend not configured
        return {
            "message": "Email functionality not configured. Please set RESEND_API_KEY and SENDER_EMAIL.",
            "status": "skipped"
        }
    
    try:
        import resend
        resend.api_key = resend_key
        
        verification_url = f"{os.environ.get('FRONTEND_URL', 'http://localhost:3000')}/verify/{warranty['warranty_code']}"
        customer_name = warranty.get("customer_name") or "Customer"
        vehicle_text = " ".join(
            part for part in [
                warranty.get("vehicle_year"),
                warranty.get("vehicle_make"),
                warranty.get("vehicle_model"),
            ]
            if part
        ) or "-"
        ppf_product = warranty.get("ppf_product") or "-"
        expiry_text = str(warranty.get("expiry_date") or "")[:10] or "N/A"
        
        html_content = f"""
        <html>
        <body style="font-family: Arial, sans-serif; background-color: #050505; color: #fff; padding: 40px;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #0A0A0A; padding: 40px; border: 1px solid #27272A;">
                <h1 style="color: #D4AF37; text-align: center;">D-FENCE</h1>
                <p style="color: #A1A1AA; text-align: center; margin-bottom: 30px;">by Wheelspa Private Limited</p>
                
                <h2 style="color: #fff;">Your Warranty Certificate</h2>
                
                <p>Dear {customer_name},</p>
                
                <p>Thank you for choosing D-Fence Paint Protection Film service. Your warranty has been registered successfully.</p>
                
                <div style="background-color: #121212; padding: 20px; margin: 20px 0; border-left: 3px solid #D4AF37;">
                    <p><strong style="color: #D4AF37;">Warranty Code:</strong> {warranty['warranty_code']}</p>
                    <p><strong style="color: #D4AF37;">Vehicle:</strong> {vehicle_text}</p>
                    <p><strong style="color: #D4AF37;">PPF Product:</strong> {ppf_product}</p>
                    <p><strong style="color: #D4AF37;">Material:</strong> {warranty.get('material') or '-'}</p>
                    <p><strong style="color: #D4AF37;">Coverage:</strong> {format_coverage(warranty.get('ppf_coverage'))}</p>
                    <p><strong style="color: #D4AF37;">Valid Until:</strong> {expiry_text}</p>
                </div>
                
                <p>You can verify your warranty anytime at:</p>
                <p><a href="{verification_url}" style="color: #00F0FF;">{verification_url}</a></p>
                
                <p style="margin-top: 30px; color: #A1A1AA; font-size: 12px;">
                    This is an automated message from D-Fence Warranty Management System.
                </p>
            </div>
        </body>
        </html>
        """
        
        params: resend.Emails.SendParams = {
            "from": sender_email,
            "to": [customer_email],
            "subject": f"Your D-Fence Warranty Certificate - {warranty['warranty_code']}",
            "html": html_content,
        }
        
        resend.Emails.send(params)
        
        return {"message": "Email sent successfully", "status": "sent"}
    except Exception as e:
        logger.error(f"Failed to send email: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to send email: {str(e)}")

# ============== ROOT ROUTE ==============

@api_router.get("/")
async def root():
    return {"message": "D-Fence Warranty Management API", "version": "1.0.0"}

# Include the router in the main app
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

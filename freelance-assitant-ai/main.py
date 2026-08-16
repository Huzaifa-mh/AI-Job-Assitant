from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from extractor import extract_text_from_pdf
from skill_extractor import extract_skills
from matcher import calculate_match
from ai_provider import generate_content, AIProviderError
from prompt_builder import build_prompt, build_athena_system_prompt, build_email_classification_prompt, build_email_draft_prompt, build_whatsapp_job_parse_prompt, build_resume_tailor_prompt
from whatsapp_parser import extract_email, extract_phone
from db import get_connection
import os
import logging
import json

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI()

# Logs every registered route on startup so a stale/un-reloaded uvicorn process
# (the usual cause of a 404 on a route that clearly exists in this file) is easy
# to tell apart from an actual registration bug — just diff this list against
# the endpoints defined below.
@app.on_event("startup")
async def log_registered_routes():
    routes = sorted(f"{','.join(r.methods)} {r.path}" for r in app.routes if hasattr(r, "methods"))
    logger.info("Registered routes:\n" + "\n".join(routes))


class ResumeRequest(BaseModel):
    resume_id: int
    file_path: str
    
@app.post("/process-resume")
async def process_resume(data: ResumeRequest):
    logger.info(f"Processing resume {data.resume_id} from path: {data.file_path}")
    try:
        # Check if file exists
        if not os.path.exists(data.file_path):
            logger.error(f"File not found: {data.file_path}")
            raise HTTPException(status_code=400, detail=f"File not found: {data.file_path}")
        
        raw_text = extract_text_from_pdf(data.file_path)
        
        if not raw_text:
            logger.warning(f"No text extracted from resume {data.resume_id}")
            raise HTTPException(status_code=400, detail="Could not extract text from the PDF.")

        logger.info(f"Successfully extracted {len(raw_text)} characters from resume {data.resume_id}")
        
        # database connection
        conn = get_connection()
        cursor = conn.cursor()
        
        cursor.execute(
            """
            UPDATE Resumes
            SET raw_text = %s,
            status = %s
            WHERE resume_id = %s
            """,
            (raw_text, "processed", data.resume_id)
            
        )
        
        conn.commit()
        logger.info(f"Database updated successfully for resume {data.resume_id}")
        cursor.close()
        conn.close()
        
        return {
            "message": "Resume processed successfully.",
            "resume_id": data.resume_id,
            "status": "processed",
            "chars_extracted": len(raw_text)
        }
        
    except Exception as e:
        logger.error(f"Error processing resume {data.resume_id}: {str(e)}", exc_info=True)
        
        try:
            conn = get_connection()
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE Resumes
                SET status = %s
                WHERE resume_id = %s
                """,
                ("failed", data.resume_id)
            )
            conn.commit()
            cursor.close()
            conn.close()
            logger.info(f"Marked resume {data.resume_id} as failed")
        except Exception as db_error:
            logger.error(f"Failed to update resume status in database: {str(db_error)}")
        
        raise HTTPException(status_code=500, detail=f"An error occurred while processing the resume: {str(e)}")



class MatchRequest(BaseModel):
    user_id: int
    resume_id: int
    job_id: int

@app.post("/match-job")
async def match_job(data: MatchRequest):
    try:
        conn = get_connection()
        cursor = conn.cursor()
        
        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE resume_id = %s AND user_id = %s",
            (data.resume_id, data.user_id)
        )
        
        resume_row = cursor.fetchone()
        if not resume_row:
            raise HTTPException(status_code=404, detail="Resume not found.")
        
        cursor.execute(
            "SELECT description FROM Jobs WHERE job_id = %s",
            (data.job_id,)
        )
        job_row = cursor.fetchone()
        if not job_row:
            raise HTTPException(status_code=404, detail="Job not found.")
        
        resume_text = resume_row["raw_text"]
        if not resume_text:
            raise HTTPException(
            status_code=400,
            detail="Resume text is empty. Process resume first."
        )
        job_desc = job_row["description"]
        
        if not job_desc:
            raise HTTPException(
            status_code=400,
            detail="Job description is empty."
        )
        
        result = calculate_match(resume_text, job_desc)

        missing_json = json.dumps(result["missing_skills"])
        matched_json = json.dumps(result["matched_skills"])

        cursor.execute(
          """
            IF EXISTS (
                SELECT 1 FROM Job_Matches
                WHERE user_id = %s AND resume_id = %s AND job_id = %s
            )
                UPDATE Job_Matches
                SET match_score    = %s,
                    missing_skills = %s,
                    matched_skills = %s,
                    matched_at     = GETDATE()
                WHERE user_id = %s AND resume_id = %s AND job_id = %s
            ELSE
                INSERT INTO Job_Matches (user_id, resume_id, job_id, match_score, missing_skills, matched_skills)
                VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (
                data.user_id, data.resume_id, data.job_id,
                result["match_score"], missing_json, matched_json,
                data.user_id, data.resume_id, data.job_id,
                data.user_id, data.resume_id, data.job_id,
                result["match_score"], missing_json, matched_json
            )

        )
        conn.commit()
        cursor.close()
        conn.close()
        
        return {
            "match_score":    result["match_score"],
            "matched_skills": result["matched_skills"],
            "missing_skills": result["missing_skills"],
            "resume_skills":  result["resume_skills"],
            "job_skills":     result["job_skills"],
            "method":         result["method"],
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Match job error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    
class BulkMatchRequest(BaseModel):
    user_id: int
    resume_id: int

@app.post("/match-all-jobs")
async def match_all_jobs(data: BulkMatchRequest):
    try:
        conn = get_connection()
        cursor = conn.cursor()
        
        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE resume_id = %s AND user_id = %s",
            (data.resume_id, data.user_id)
        )
        resume_row = cursor.fetchone()
        if not resume_row:
            raise HTTPException(status_code=404, detail="Resume not found.")
        
        resume_text = resume_row["raw_text"]
        
        cursor.execute("SELECT job_id, description FROM Jobs")
        jobs = cursor.fetchall()
        
        if not jobs:
            raise HTTPException(status_code=404, detail="No jobs in database.")
        
        results = []
        
        for job in jobs:
            job_id = job["job_id"]
            job_desc = job["description"] or ""
            
            result = calculate_match(resume_text, job_desc)
            missing_json = json.dumps(result["missing_skills"])
            matched_json = json.dumps(result["matched_skills"])

            cursor.execute(
                """
                IF EXISTS (
                    SELECT 1 FROM Job_Matches WHERE user_id = %s AND resume_id = %s AND job_id = %s
                )
                    UPDATE Job_Matches
                    SET match_score = %s, missing_skills = %s, matched_skills = %s, matched_at = GETDATE()
                    WHERE user_id = %s AND resume_id = %s AND job_id = %s
                ELSE
                    INSERT INTO Job_Matches (user_id, resume_id, job_id, match_score, missing_skills, matched_skills)
                    VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (
                    data.user_id, data.resume_id, job_id,
                    result["match_score"], missing_json, matched_json,
                    data.user_id, data.resume_id, job_id,
                    data.user_id, data.resume_id, job_id,
                    result["match_score"], missing_json, matched_json,
                )
            )
            
            results.append({
                "job_id": job_id,
                "match_score": result["match_score"],
                "matched_skills": result["matched_skills"],
                "missing_skills": result["missing_skills"],
            })
            
        conn.commit()
        cursor.close()
        conn.close()
        
        results.sort(key=lambda x: x["match_score"], reverse=True)
        
        return {
            "total_jobs_matched": len(results),
            "matches": results
        }
        
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    
@app.get("/health")
async def health_check():
    return {"status": "ok"}


class ProposalRequest(BaseModel):
    user_id:      int
    resume_id:    int
    job_id:       int
    content_type: str  # 'cover_letter' | 'proposal'

@app.post("/generate-proposal")
async def generate_proposal(data: ProposalRequest):
    if data.content_type not in ("cover_letter", "proposal"):
        raise HTTPException(status_code=400, detail="content_type must be 'cover_letter' or 'proposal'")

    try:
        conn = get_connection()
        cursor = conn.cursor()

        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE resume_id = %s AND user_id = %s",
            (data.resume_id, data.user_id)
        )
        resume_row = cursor.fetchone()
        if not resume_row or not resume_row["raw_text"]:
            raise HTTPException(status_code=400, detail="Resume not found or not yet processed.")

        cursor.execute(
            "SELECT title, company, description, employment_type FROM Jobs WHERE job_id = %s",
            (data.job_id,)
        )
        job_row = cursor.fetchone()
        if not job_row:
            raise HTTPException(status_code=404, detail="Job not found.")

        cursor.execute(
            "SELECT match_score, missing_skills, matched_skills FROM Job_Matches WHERE user_id = %s AND resume_id = %s AND job_id = %s",
            (data.user_id, data.resume_id, data.job_id)
        )
        match_row = cursor.fetchone()
        if not match_row:
            raise HTTPException(status_code=400, detail="Run job matching before generating a proposal.")

        cursor.close()
        conn.close()

        match = {
            "match_score":    match_row["match_score"],
            "missing_skills": json.loads(match_row["missing_skills"] or "[]"),
            "matched_skills": json.loads(match_row["matched_skills"] or "[]"),
        }

        prompt = build_prompt(data.content_type, resume_row["raw_text"], job_row, match)
        content = generate_content(prompt)

        return {"content": content, "ai_powered": True}

    except HTTPException:
        raise
    except AIProviderError as e:
        logger.error(f"Proposal generation error: {str(e)}")
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"Proposal generation error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

class TailorResumeRequest(BaseModel):
    user_id:   int
    resume_id: int
    job_id:    int

@app.post("/tailor-resume")
async def tailor_resume(data: TailorResumeRequest):
    try:
        conn = get_connection()
        cursor = conn.cursor()

        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE resume_id = %s AND user_id = %s",
            (data.resume_id, data.user_id)
        )
        resume_row = cursor.fetchone()
        if not resume_row or not resume_row["raw_text"]:
            raise HTTPException(status_code=400, detail="Resume not found or not yet processed.")

        cursor.execute(
            "SELECT title, company, description, employment_type FROM Jobs WHERE job_id = %s",
            (data.job_id,)
        )
        job_row = cursor.fetchone()
        if not job_row:
            raise HTTPException(status_code=404, detail="Job not found.")

        cursor.execute(
            "SELECT match_score, missing_skills, matched_skills FROM Job_Matches WHERE user_id = %s AND resume_id = %s AND job_id = %s",
            (data.user_id, data.resume_id, data.job_id)
        )
        match_row = cursor.fetchone()
        if not match_row:
            raise HTTPException(status_code=400, detail="Run job matching before tailoring a resume.")

        cursor.close()
        conn.close()

        match = {
            "match_score":    match_row["match_score"],
            "missing_skills": json.loads(match_row["missing_skills"] or "[]"),
            "matched_skills": json.loads(match_row["matched_skills"] or "[]"),
        }

        prompt = build_resume_tailor_prompt(resume_row["raw_text"], job_row, match)
        raw_content = generate_content(prompt)

        try:
            cleaned = raw_content.strip()
            if cleaned.startswith("```"):
                cleaned = cleaned.split("```")[1]
                if cleaned.startswith("json"):
                    cleaned = cleaned[4:]
            tailored_resume = json.loads(cleaned)
        except (json.JSONDecodeError, IndexError):
            logger.warning(f"Resume tailor response wasn't valid JSON for job {data.job_id}, falling back to raw text")
            tailored_resume = {"summary": raw_content, "skills": [], "experience": [], "education": []}

        return {
            "tailored_resume":   tailored_resume,
            "injected_keywords": match["missing_skills"],
            "job_title":         job_row["title"],
            "company":           job_row["company"],
        }

    except HTTPException:
        raise
    except AIProviderError as e:
        logger.error(f"Resume tailoring error: {str(e)}")
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"Resume tailoring error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


class AthenaMessage(BaseModel):
    role:    str   # "user" | "assistant"
    content: str

class AthenaChatRequest(BaseModel):
    message: str
    history: list[AthenaMessage] = []
    context: dict = {}

@app.post("/athena-chat")
async def athena_chat(data: AthenaChatRequest):
    try:
        system_prompt = build_athena_system_prompt(data.context)
        messages = [{"role": "system", "content": system_prompt}]
        messages += [{"role": m.role, "content": m.content} for m in data.history[-10:]]
        messages.append({"role": "user", "content": data.message})

        content = generate_content(messages=messages, temperature=0.2, top_p=0.8, max_tokens=700)
        return {"content": content, "ai_powered": True}

    except AIProviderError as e:
        logger.error(f"Athena chat error: {str(e)}")
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"Athena chat error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


class FormFillRequest(BaseModel):
    user_id:   int
    resume_id: int
    fields:    list

@app.post("/map-form-fields")
async def map_form_fields(data: FormFillRequest):
    try:
        conn   = get_connection()
        cursor = conn.cursor()

        # 1. Get user profile
        cursor.execute(
            "SELECT full_name, email FROM Users WHERE user_id = %s",
            (data.user_id,)
        )
        user = cursor.fetchone()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")

        # 2. Get resume raw text
        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE resume_id = %s AND user_id = %s",
            (data.resume_id, data.user_id)
        )
        resume_row = cursor.fetchone()
        cursor.close()
        conn.close()

        resume_text = resume_row["raw_text"] if resume_row else ""

        # 3. Parse useful info from resume using regex
        import re

        full_name  = user["full_name"] or ""
        name_parts = full_name.strip().split()
        first_name = name_parts[0]                          if len(name_parts) >= 1 else ""
        last_name  = name_parts[-1]                         if len(name_parts) >= 2 else ""
        middle_name= " ".join(name_parts[1:-1])             if len(name_parts) >= 3 else ""
        email      = user["email"] or ""

        # Extract phone from resume text
        phone_match = re.search(
            r'(\+?\d[\d\s\-().]{7,}\d)', resume_text
        )
        phone = phone_match.group(0).strip() if phone_match else ""

        # Extract LinkedIn URL from resume text
        linkedin_match = re.search(
            r'(https?://(?:www\.)?linkedin\.com/in/[^\s,)\]]+)', resume_text
        )
        linkedin_url = linkedin_match.group(0).strip() if linkedin_match else ""

        # Extract GitHub URL
        github_match = re.search(
            r'(https?://(?:www\.)?github\.com/[^\s,)\]]+)', resume_text
        )
        github_url = github_match.group(0).strip() if github_match else ""

        # 4. Rule-based field matching
        SALARY_KEYWORDS   = ["salary", "ctc", "compensation", "pay", "package"]
        SKIP_FIELD_NAMES  = ["g-recaptcha-response", "recaptcha", "captcha", "csrf"]
        SKIP_FIELD_TYPES  = ["file"]

        def match_field(field: dict) -> dict:
            label = field.get("label", "").lower()
            name  = field.get("name",  "").lower()
            ftype = field.get("type",  "text").lower()
            key   = label + " " + name

            # Always skip these
            if ftype in SKIP_FIELD_TYPES:
                return build_result(field, "", "skip", "File upload — user handles manually")

            for skip in SKIP_FIELD_NAMES:
                if skip in key:
                    return build_result(field, "", "skip", "System field — not fillable")

            # Salary fields — leave blank for user
            for s in SALARY_KEYWORDS:
                if s in key:
                    return build_result(field, "", "skip", "Salary — user fills this manually")

            # Name fields
            if any(k in key for k in ["first_name", "first name", "firstname", "given name"]):
                return build_result(field, first_name, "high", "First name from profile")

            if any(k in key for k in ["last_name", "last name", "lastname", "surname", "family name"]):
                return build_result(field, last_name, "high", "Last name from profile")

            if any(k in key for k in ["middle_name", "middle name", "middlename"]):
                return build_result(field, middle_name, "high", "Middle name from profile")

            if any(k in key for k in ["full_name", "full name", "fullname", "your name"]):
                return build_result(field, full_name, "high", "Full name from profile")

            # Contact fields
            if any(k in key for k in ["email", "e-mail", "email address"]):
                return build_result(field, email, "high", "Email from profile")

            if any(k in key for k in ["mobile", "cell", "phone", "contact", "telephone"]):
                return build_result(field, phone, "medium" if phone else "low", 
                                    "Phone extracted from resume" if phone else "Phone not found in resume")

            # Profile links
            if any(k in key for k in ["linkedin", "linkedin url", "linkedin profile"]):
                return build_result(field, linkedin_url, "high" if linkedin_url else "low",
                                    "LinkedIn URL from resume" if linkedin_url else "LinkedIn URL not found in resume")

            if any(k in key for k in ["github", "github url", "github profile"]):
                return build_result(field, github_url, "high" if github_url else "low",
                                    "GitHub URL from resume" if github_url else "GitHub URL not found in resume")

            if any(k in key for k in ["hyperlink", "profile link", "portfolio", "website", "url"]):
                val = linkedin_url or github_url or ""
                return build_result(field, val, "medium" if val else "low",
                                    "Profile link from resume" if val else "No profile link found in resume")

            # Cover letter / summary
            if any(k in key for k in ["cover letter", "cover_letter", "coverletter", "message", "why", "motivation"]):
                return build_result(field, "", "skip", "Cover letter — will be handled by proposal generator")

            # Default — cannot determine
            return build_result(field, "", "low", "Could not determine value from resume")

        def build_result(field, value, confidence, reason):
            return {
                "name":            field.get("name",  ""),
                "label":           field.get("label", ""),
                "type":            field.get("type",  "text"),
                "suggested_value": value,
                "confidence":      confidence,
                "reason":          reason,
            }

        # 5. Map all fields
        mapped_fields   = [match_field(f) for f in data.fields]

        high_confidence = [f for f in mapped_fields if f["confidence"] == "high"]
        needs_review    = [f for f in mapped_fields if f["confidence"] in ("medium", "low")]
        skipped         = [f for f in mapped_fields if f["confidence"] == "skip"]

        return {
            "success":       True,
            "total_fields":  len(mapped_fields),
            "auto_filled":   len(high_confidence),
            "needs_review":  len(needs_review),
            "skipped":       len(skipped),
            "mapped_fields": mapped_fields,
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


VALID_EMAIL_CATEGORIES = {"INTERVIEW_INVITE", "REJECTION", "OFFER", "ACTION_REQUIRED", "OTHER"}
MAX_EMAILS_PER_BATCH = 15


def _parse_json_array(text: str):
    cleaned = text.strip()
    # Strip ```json ... ``` / ``` ... ``` fences some models wrap responses in
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if "\n" in cleaned:
            cleaned = cleaned.split("\n", 1)[1]

    start, end = cleaned.find("["), cleaned.rfind("]")
    if start == -1 or end == -1:
        raise ValueError("No JSON array found in AI response.")

    return json.loads(cleaned[start:end + 1])


def _parse_json_object(text: str):
    cleaned = text.strip()
    # Strip ```json ... ``` / ``` ... ``` fences some models wrap responses in
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if "\n" in cleaned:
            cleaned = cleaned.split("\n", 1)[1]

    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("No JSON object found in AI response.")

    return json.loads(cleaned[start:end + 1])


class EmailItem(BaseModel):
    id:      str | None = None
    sender:  str | None = None
    subject: str | None = None
    date:    str | None = None
    snippet: str | None = None
    body:    str = ""

class ClassifyEmailsRequest(BaseModel):
    emails: list[EmailItem]

@app.post("/api/ai/classify-emails")
async def classify_emails(data: ClassifyEmailsRequest):
    if not data.emails:
        return {"results": []}

    emails = data.emails[:MAX_EMAILS_PER_BATCH]  # safety cap regardless of caller

    try:
        prompt = build_email_classification_prompt([e.dict() for e in emails])
        content = generate_content(prompt, temperature=0.2, max_tokens=1500)

        try:
            parsed = _parse_json_array(content)
        except (ValueError, json.JSONDecodeError) as parse_error:
            logger.error(f"Failed to parse email classification response: {parse_error}. Raw: {content[:500]}")
            # Fail soft — return a generic classification per email rather than the whole batch
            parsed = [
                {"index": i, "category": "OTHER", "company_name": "Unknown", "summary": "Could not classify this email."}
                for i in range(len(emails))
            ]

        results = []
        for i, email in enumerate(emails):
            match = next((p for p in parsed if p.get("index") == i), parsed[i] if i < len(parsed) else {})
            category = match.get("category") if match.get("category") in VALID_EMAIL_CATEGORIES else "OTHER"
            results.append({
                "id":           email.id,
                "category":     category,
                "company_name": match.get("company_name") or "Unknown",
                "summary":      match.get("summary") or "",
            })

        return {"results": results}

    except AIProviderError as e:
        logger.error(f"Email classification error: {str(e)}")
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"Email classification error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


VALID_DRAFT_TYPES = {"COLD_OUTREACH", "FOLLOW_UP"}

class EmailDraftRequest(BaseModel):
    type:            str
    user_id:         int
    job_title:       str | None = None
    company_name:    str | None = None
    recipient_email: str | None = None
    context_notes:   str | None = None
    user_skills:     list[str] = []
    recruiter_email: str | None = None  # deprecated alias for recipient_email, kept for backward compatibility

def _split_subject_body(content: str):
    lines = content.strip().split("\n")
    if lines and lines[0].lower().startswith("subject:"):
        subject = lines[0].split(":", 1)[1].strip()
        body = "\n".join(lines[1:]).strip()
        return subject, body
    return "Regarding your application", content.strip()

@app.post("/api/ai/generate-email-draft")
async def generate_email_draft(data: EmailDraftRequest):
    if data.type not in VALID_DRAFT_TYPES:
        raise HTTPException(status_code=400, detail="type must be 'COLD_OUTREACH' or 'FOLLOW_UP'")

    try:
        conn = get_connection()
        cursor = conn.cursor()

        cursor.execute("SELECT full_name FROM Users WHERE user_id = %s", (data.user_id,))
        user_row = cursor.fetchone()
        if not user_row:
            cursor.close()
            conn.close()
            raise HTTPException(status_code=404, detail="User not found.")

        # Uses the user's ACTIVE resume for context, consistent with matching/proposals.
        cursor.execute(
            "SELECT raw_text FROM Resumes WHERE user_id = %s AND is_active = 1",
            (data.user_id,)
        )
        resume_row = cursor.fetchone()
        cursor.close()
        conn.close()

        resume_text = (resume_row["raw_text"] if resume_row else "") or ""

        prompt = build_email_draft_prompt(
            draft_type=data.type,
            full_name=user_row["full_name"] or "",
            job_title=data.job_title or "",
            company_name=data.company_name or "",
            recipient_email=data.recipient_email or data.recruiter_email or "",
            user_skills=data.user_skills,
            resume_text=resume_text,
            context_notes=data.context_notes or "",
        )

        content = generate_content(prompt, temperature=0.6, max_tokens=500)
        subject, body = _split_subject_body(content)

        return {"subject": subject, "body": body, "ai_powered": True}

    except HTTPException:
        raise
    except AIProviderError as e:
        logger.error(f"Email draft generation error: {str(e)}")
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"Email draft generation error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


class MatchTextRequest(BaseModel):
    resume_text:     str
    job_description: str


@app.post("/api/ai/match-text")
async def match_text(data: MatchTextRequest):
    """
    Same scoring logic as /match-job (calculate_match: 70% skill-overlap + 30%
    TF-IDF), but takes raw text directly instead of resume_id/job_id — for
    callers scoring text that isn't backed by a Resumes/Jobs row yet (e.g. a
    freshly-parsed WhatsApp job post).
    """
    resume_text = (data.resume_text or "").strip()
    job_description = (data.job_description or "").strip()

    if not resume_text or not job_description:
        return {"match_score": 0, "matched_skills": [], "missing_skills": [], "method": "insufficient_text"}

    try:
        result = calculate_match(resume_text, job_description)
        return {
            "match_score":     result["match_score"],
            "matched_skills":  result["matched_skills"],
            "missing_skills":  result["missing_skills"],
            "method":          result["method"],
        }
    except Exception as e:
        logger.error(f"Text match error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


class WhatsAppJobParseRequest(BaseModel):
    raw_text:    str
    sender_info: str | None = None
    timestamp:   str | None = None


def _empty_whatsapp_job_result() -> dict:
    return {
        "is_job":          False,
        "title":           None,
        "company_name":    None,
        "recruiter_email": None,
        "recruiter_phone": None,
        "location":        None,
        "skills":          [],
        "summary":         "",
    }


@app.post("/api/ai/parse-whatsapp-job")
async def parse_whatsapp_job(data: WhatsAppJobParseRequest):
    raw_text = (data.raw_text or "").strip()
    if not raw_text:
        return _empty_whatsapp_job_result()

    # Regex fallback runs unconditionally, so contact info survives even if the
    # LLM call fails outright or the model omits it despite instructions.
    regex_email = extract_email(raw_text)
    regex_phone = extract_phone(raw_text)

    try:
        prompt = build_whatsapp_job_parse_prompt(raw_text, data.sender_info or "", data.timestamp or "")
        content = generate_content(prompt, temperature=0.2, max_tokens=500)

        try:
            parsed = _parse_json_object(content)
        except (ValueError, json.JSONDecodeError) as parse_error:
            logger.error(f"Failed to parse WhatsApp job extraction response: {parse_error}. Raw: {content[:500]}")
            parsed = {}

    except AIProviderError as e:
        logger.error(f"WhatsApp job parsing error: {str(e)}")
        parsed = {}
    except Exception as e:
        logger.error(f"WhatsApp job parsing error: {str(e)}", exc_info=True)
        parsed = {}

    skills = parsed.get("skills")
    if not isinstance(skills, list):
        skills = []
    skills = [s for s in (str(s).strip() for s in skills) if s]

    return {
        "is_job":          bool(parsed.get("is_job", False)),
        "title":           parsed.get("title") or None,
        "company_name":    parsed.get("company_name") or None,
        "recruiter_email": parsed.get("recruiter_email") or regex_email,
        "recruiter_phone": parsed.get("recruiter_phone") or regex_phone,
        "location":        parsed.get("location") or None,
        "skills":          skills,
        "summary":         parsed.get("summary") or "",
    }
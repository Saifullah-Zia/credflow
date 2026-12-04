"""Outgoing email over SMTP (Google Workspace: smtp.gmail.com, port 587, app password).

Emails are only sent after a person clicks Send in the app. Google keeps a copy in the
mailbox's Sent folder, so the team can see everything that went out.
"""
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from .config import settings

EMAIL_RE = re.compile(r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$")


class MailError(Exception):
    """A readable reason the email could not be sent."""


def email_live() -> bool:
    return bool(settings.smtp_user and settings.smtp_password)


def email_from() -> str:
    return settings.smtp_user if email_live() else ""


def parse_recipients(to: str) -> list[str]:
    addrs = [a.strip() for a in re.split(r"[,;]", to or "") if a.strip()]
    if not addrs:
        raise MailError("Enter the recipient's email address")
    bad = [a for a in addrs if not EMAIL_RE.match(a)]
    if bad:
        raise MailError(f"Not a valid email address: {', '.join(bad)}")
    return addrs


def split_subject(text: str, default: str) -> tuple[str, str]:
    """Drafts start with 'Subject: ...' on the first line; split it from the body."""
    lines = (text or "").strip().splitlines()
    if lines and lines[0].lower().startswith("subject:"):
        return lines[0].split(":", 1)[1].strip() or default, "\n".join(lines[1:]).strip()
    return default, (text or "").strip()


def send_email(to: str, subject: str, body: str, from_name: str = "") -> list[str]:
    """Send a plain-text email. Returns the recipient list. Raises MailError."""
    if not email_live():
        raise MailError("Email sending is not set up. Add SMTP_USER and SMTP_PASSWORD to backend/.env")
    rcpts = parse_recipients(to)
    if not subject.strip():
        raise MailError("The email needs a subject")
    if not body.strip():
        raise MailError("The email is empty")
    msg = EmailMessage()
    msg["From"] = formataddr((settings.mail_from_name or from_name, settings.smtp_user))
    msg["To"] = ", ".join(rcpts)
    msg["Subject"] = subject.strip()
    msg["Reply-To"] = settings.smtp_user
    msg["Message-ID"] = make_msgid(domain=settings.smtp_user.split("@")[-1])
    msg.set_content(body.strip() + "\n")
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as s:
            s.starttls(context=ssl.create_default_context())
            s.login(settings.smtp_user, settings.smtp_password.replace(" ", ""))
            s.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        raise MailError("Google refused the sign-in. Check SMTP_USER and the app password in backend/.env") from None
    except smtplib.SMTPRecipientsRefused:
        raise MailError(f"The mail server refused the address: {', '.join(rcpts)}") from None
    except (smtplib.SMTPException, OSError) as e:
        raise MailError(f"Could not send the email ({e.__class__.__name__}: {e}). Check the internet connection and try again.") from None
    return rcpts

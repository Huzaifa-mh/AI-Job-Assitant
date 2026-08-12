import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { emailAPI } from '../services/api';
import { formatDate } from '../utils/helpers';
import AppLayout, { useAppToast } from '../components/layout/AppLayout';
import Card       from '../components/ui/Card';
import Button     from '../components/ui/Button';
import Badge      from '../components/ui/Badge';
import Input      from '../components/ui/Input';
import Spinner    from '../components/ui/Spinner';
import EmptyState from '../components/ui/EmptyState';
import Modal      from '../components/ui/Modal';
import {
  Mail, RefreshCw, CheckCircle, Sparkles, Send, Save,
  Building2, CalendarDays, AlertTriangle, Award, XCircle,
  AlertCircle, PlusCircle, User,
} from 'lucide-react';

/* ── Category -> visual style ── */
const CATEGORY_STYLES = {
  INTERVIEW_INVITE: { color: 'success', label: 'Interview Invite', icon: CheckCircle },
  OFFER:             { color: 'warning', label: 'Offer',            icon: Award       },
  REJECTION:         { color: 'danger',  label: 'Rejection',        icon: XCircle     },
  ACTION_REQUIRED:   { color: 'blue',    label: 'Action Required',  icon: AlertCircle },
  OTHER:             { color: 'blue',    label: 'Other',            icon: Mail        },
};

/* ── Pulls a bare email address out of a "Name <email@x.com>" From header ── */
const extractEmailAddress = (sender = '') => {
  const match = sender.match(/<([^>]+)>/);
  return match ? match[1] : sender;
};

const GMAIL_PARAM_MESSAGES = {
  connected:     ['success', 'Gmail connected successfully!'],
  denied:        ['warning', 'Gmail connection was cancelled.'],
  error:         ['error',   'Failed to connect Gmail. Please try again.'],
  invalid_state: ['error',   'Gmail connection session expired. Please try again.'],
};

export default function Emails() {
  const toast = useAppToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [statusLoading, setStatusLoading] = useState(true);
  const [connected,     setConnected]     = useState(false);
  const [connecting,    setConnecting]    = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [emails,        setEmails]        = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [synced,        setSynced]        = useState(false);

  const [modalOpen,   setModalOpen]   = useState(false);
  const [draftForm,   setDraftForm]   = useState({
    type: 'COLD_OUTREACH', recipient_email: '', job_title: '', company_name: '', context_notes: '',
  });
  const [generating,  setGenerating]  = useState(false);
  const [draft,       setDraft]       = useState(null); // { subject, body }
  const [saving,      setSaving]      = useState(false);
  const [sending,     setSending]     = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  /* ── Gmail connection status ── */
  const fetchStatus = async () => {
    setStatusLoading(true);
    try {
      const { data } = await emailAPI.getStatus();
      if (isMountedRef.current) setConnected(!!data.connected);
    } catch {
      if (isMountedRef.current) setConnected(false);
    } finally {
      if (isMountedRef.current) setStatusLoading(false);
    }
  };

  useEffect(() => { fetchStatus(); }, []);

  /* ── Handle the ?gmail=... redirect from the OAuth callback ── */
  useEffect(() => {
    const gmailParam = searchParams.get('gmail');
    if (!gmailParam) return;

    const [type, message] = GMAIL_PARAM_MESSAGES[gmailParam] || ['info', 'Gmail connection updated.'];
    toast?.[type]?.(message);

    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('gmail');
      return next;
    }, { replace: true });

    if (gmailParam === 'connected') fetchStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── Connect / Disconnect ── */
  const connectGmail = async () => {
    setConnecting(true);
    try {
      const { data } = await emailAPI.getAuthUrl();
      window.location.href = data.url;
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to start Gmail connection.');
      setConnecting(false);
    }
  };

  const disconnectGmail = async () => {
    setDisconnecting(true);
    try {
      await emailAPI.disconnect();
      setConnected(false);
      setEmails([]);
      setSynced(false);
      toast?.success('Gmail account disconnected.');
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to disconnect Gmail.');
    } finally {
      if (isMountedRef.current) setDisconnecting(false);
    }
  };

  /* ── Sync job emails ── */
  const syncEmails = async () => {
    setEmailsLoading(true);
    try {
      const { data } = await emailAPI.fetchJobEmails();
      setEmails(data.emails || []);
      setSynced(true);
      if (data.classified === false) {
        toast?.warning(data.classification_error || 'Emails synced, but AI classification is unavailable right now.');
      } else {
        toast?.success(`Synced ${data.emails?.length || 0} job-related email${data.emails?.length === 1 ? '' : 's'}.`);
      }
    } catch (e) {
      if (e.response?.status === 428) {
        toast?.error('Please connect your Gmail account first.');
      } else {
        toast?.error(e.response?.data?.message || 'Failed to sync emails.');
      }
    } finally {
      if (isMountedRef.current) setEmailsLoading(false);
    }
  };

  /* ── Draft modal ── */
  const openDraftModal = (email = null) => {
    setDraft(null);
    if (email) {
      setDraftForm({
        type:            'FOLLOW_UP',
        recipient_email: extractEmailAddress(email.sender),
        job_title:       '',
        company_name:    email.company_name || '',
        context_notes:   email.summary ? `Regarding: ${email.summary}` : `Regarding: ${email.subject || ''}`,
      });
    } else {
      setDraftForm({ type: 'COLD_OUTREACH', recipient_email: '', job_title: '', company_name: '', context_notes: '' });
    }
    setModalOpen(true);
  };

  const generateDraft = async () => {
    if (!draftForm.recipient_email) {
      toast?.error('Recipient email is required.');
      return;
    }
    setGenerating(true);
    try {
      const { data } = await emailAPI.generateDraft(draftForm);
      setDraft({ subject: data.subject, body: data.body });
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to generate draft.');
    } finally {
      if (isMountedRef.current) setGenerating(false);
    }
  };

  const saveToGmailDrafts = async () => {
    setSaving(true);
    try {
      await emailAPI.createDraft({ to: draftForm.recipient_email, subject: draft.subject, body: draft.body });
      toast?.success('Saved to Gmail Drafts!');
      setModalOpen(false);
    } catch (e) {
      if (e.response?.status === 428) {
        toast?.error('Please connect your Gmail account first.');
      } else {
        toast?.error(e.response?.data?.message || 'Failed to save draft.');
      }
    } finally {
      if (isMountedRef.current) setSaving(false);
    }
  };

  const sendNow = async () => {
    setSending(true);
    try {
      await emailAPI.send({ to: draftForm.recipient_email, subject: draft.subject, body: draft.body });
      toast?.success('Email sent!');
      setModalOpen(false);
    } catch (e) {
      if (e.response?.status === 428) {
        toast?.error('Please connect your Gmail account first.');
      } else {
        toast?.error(e.response?.data?.message || 'Failed to send email.');
      }
    } finally {
      if (isMountedRef.current) setSending(false);
    }
  };

  return (
    <AppLayout>
      <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

        {/* ── Header ── */}
        <div className="anim-fadeInUp" style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-end', flexWrap:'wrap', gap:12 }}>
          <div>
            <h1 style={{ fontSize:22, fontWeight:700, color:'var(--text-primary)', marginBottom:4 }}>
              Email Intelligence & AI Outreach
            </h1>
            <p style={{ fontSize:13, color:'var(--text-secondary)' }}>
              Track job-related emails automatically and draft AI-powered replies and outreach.
            </p>
          </div>
          {connected && (
            <Button variant="primary" size="sm" icon={<PlusCircle size={13} />} onClick={() => openDraftModal(null)}>
              New AI Outreach
            </Button>
          )}
        </div>

        {/* ── Connection status bar ── */}
        <Card className="anim-fadeInUp delay-1">
          {statusLoading ? (
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <Spinner size={18} />
              <span style={{ fontSize:13, color:'var(--text-secondary)' }}>Checking Gmail connection...</span>
            </div>
          ) : connected ? (
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:12 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                <Badge color="success" dot>Gmail Connected</Badge>
                <span style={{ fontSize:12, color:'var(--text-muted)' }}>
                  {synced ? `${emails.length} job-related email${emails.length === 1 ? '' : 's'} loaded` : 'Sync to load your latest job-related emails'}
                </span>
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <Button variant="primary" size="sm" icon={<RefreshCw size={12} />} loading={emailsLoading} onClick={syncEmails}>
                  Sync Emails
                </Button>
                <Button variant="ghost" size="sm" loading={disconnecting} onClick={disconnectGmail}>
                  Disconnect
                </Button>
              </div>
            </div>
          ) : (
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:14 }}>
              <div style={{ display:'flex', gap:12, alignItems:'flex-start' }}>
                <div style={{
                  width:36, height:36, borderRadius:10, flexShrink:0,
                  background:'rgba(245,158,11,0.1)', display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                  <AlertTriangle size={16} color="#F59E0B" />
                </div>
                <p style={{ fontSize:13, color:'var(--text-secondary)', lineHeight:1.6, maxWidth:520 }}>
                  Connect your Gmail account to automatically track interview invites, rejections, and send AI drafts.
                </p>
              </div>
              <Button variant="primary" size="sm" icon={<Mail size={13} />} loading={connecting} onClick={connectGmail}>
                Connect Gmail
              </Button>
            </div>
          )}
        </Card>

        {/* ── Categorized emails feed ── */}
        {connected && (
          <Card className="anim-fadeInUp delay-2">
            <p style={{ fontWeight:600, fontSize:15, color:'var(--text-primary)', marginBottom:16 }}>
              Job-Related Emails
            </p>

            {emailsLoading ? (
              <div style={{ display:'flex', justifyContent:'center', padding:40 }}>
                <Spinner size={28} thickness={3} />
              </div>
            ) : !synced ? (
              <EmptyState
                icon={<Mail size={22} />}
                title="Not synced yet"
                desc='Click "Sync Emails" above to fetch your latest job-related messages.'
              />
            ) : emails.length === 0 ? (
              <EmptyState
                icon="📭"
                title="No job-related emails found"
                desc="We searched for application, interview, offer, and status emails but didn't find any recent matches."
              />
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {emails.map((email, i) => {
                  const style = CATEGORY_STYLES[email.category] || CATEGORY_STYLES.OTHER;
                  const Icon  = style.icon;
                  return (
                    <div
                      key={email.id || i}
                      className={`anim-fadeInUp delay-${Math.min(i + 1, 5)}`}
                      style={{
                        background:   'var(--bg-elevated)',
                        border:       '1px solid var(--border)',
                        borderRadius: 12,
                        padding:      '14px 16px',
                        display:      'flex',
                        flexDirection:'column',
                        gap:          8,
                      }}
                    >
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12 }}>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ display:'flex', flexWrap:'wrap', alignItems:'center', gap:8, marginBottom:5 }}>
                            {email.category && (
                              <Badge color={style.color} size="sm">
                                <Icon size={10} style={{ marginRight:2 }} /> {style.label}
                              </Badge>
                            )}
                            {email.company_name && (
                              <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-secondary)' }}>
                                <Building2 size={11} /> {email.company_name}
                              </span>
                            )}
                            {email.date && (
                              <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-muted)' }}>
                                <CalendarDays size={11} /> {formatDate(email.date)}
                              </span>
                            )}
                          </div>
                          <p style={{ fontSize:13, fontWeight:600, color:'var(--text-primary)', marginBottom:2 }}>
                            {email.subject || 'No subject'}
                          </p>
                          <p style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-muted)' }}>
                            <User size={11} /> {email.sender || 'Unknown sender'}
                          </p>
                        </div>

                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Sparkles size={12} />}
                          onClick={() => openDraftModal(email)}
                        >
                          Draft AI Response
                        </Button>
                      </div>

                      {email.summary && (
                        <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.6, fontStyle:'italic' }}>
                          {email.summary}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}
      </div>

      {/* ── AI draft modal ── */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={draft ? 'Review & Send' : 'Draft AI Response'}
        maxWidth={620}
      >
        {!draft ? (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            <div>
              <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
                Email Type
              </label>
              <select
                value={draftForm.type}
                onChange={e => setDraftForm(f => ({ ...f, type: e.target.value }))}
                style={{
                  width:'100%', background:'var(--bg-elevated)',
                  border:'1px solid var(--border-light)', borderRadius:10,
                  padding:'10px 12px', color:'var(--text-primary)', fontSize:13, outline:'none',
                }}
              >
                <option value="COLD_OUTREACH">Cold Outreach</option>
                <option value="FOLLOW_UP">Follow-Up</option>
              </select>
            </div>

            <Input
              label="Recipient Email"
              required
              value={draftForm.recipient_email}
              onChange={e => setDraftForm(f => ({ ...f, recipient_email: e.target.value }))}
              placeholder="recruiter@company.com"
              icon={<Mail size={14} />}
            />
            <Input
              label="Job Title"
              value={draftForm.job_title}
              onChange={e => setDraftForm(f => ({ ...f, job_title: e.target.value }))}
              placeholder="Frontend Developer"
            />
            <Input
              label="Company"
              value={draftForm.company_name}
              onChange={e => setDraftForm(f => ({ ...f, company_name: e.target.value }))}
              placeholder="Acme Corp"
              icon={<Building2 size={14} />}
            />
            <div>
              <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
                Context Notes
              </label>
              <textarea
                value={draftForm.context_notes}
                onChange={e => setDraftForm(f => ({ ...f, context_notes: e.target.value }))}
                placeholder="Any extra context to weave into the email (e.g. referral, prior conversation)..."
                style={{
                  width:'100%', minHeight:80, background:'var(--bg-elevated)',
                  border:'1px solid var(--border-light)', borderRadius:10,
                  padding:'10px 12px', color:'var(--text-primary)', fontSize:13,
                  outline:'none', resize:'vertical', fontFamily:'var(--font)',
                }}
              />
            </div>

            <Button variant="primary" size="md" icon={<Sparkles size={13} />} loading={generating} onClick={generateDraft}>
              Generate Draft
            </Button>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <Badge color="success" dot>AI Powered</Badge>
              <Button variant="ghost" size="sm" icon={<RefreshCw size={12} />} onClick={() => setDraft(null)}>
                Edit Fields & Regenerate
              </Button>
            </div>

            <Input
              label="Subject"
              value={draft.subject}
              onChange={e => setDraft(d => ({ ...d, subject: e.target.value }))}
            />

            <div>
              <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
                Body
              </label>
              <textarea
                value={draft.body}
                onChange={e => setDraft(d => ({ ...d, body: e.target.value }))}
                style={{
                  width:'100%', minHeight:280, background:'var(--bg-elevated)',
                  border:'1px solid var(--border)', borderRadius:10, padding:14,
                  color:'var(--text-primary)', fontSize:13, lineHeight:1.8,
                  resize:'vertical', outline:'none', fontFamily:'var(--font)',
                }}
              />
            </div>

            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <Button variant="secondary" size="sm" icon={<Save size={12} />} loading={saving} onClick={saveToGmailDrafts}>
                Save to Gmail Drafts
              </Button>
              <Button variant="primary" size="sm" icon={<Send size={12} />} loading={sending} onClick={sendNow}>
                Send Email Now
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}

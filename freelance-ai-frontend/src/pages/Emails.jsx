import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { emailAPI, resumeAPI } from '../services/api';
import { formatDate, getResumeDisplayName } from '../utils/helpers';
import AppLayout, { useAppToast } from '../components/layout/AppLayout';
import Card       from '../components/ui/Card';
import Button     from '../components/ui/Button';
import Badge      from '../components/ui/Badge';
import Input      from '../components/ui/Input';
import Spinner    from '../components/ui/Spinner';
import EmptyState from '../components/ui/EmptyState';
import Drawer     from '../components/ui/Drawer';
import {
  Mail, RefreshCw, CheckCircle, Sparkles, Send, Save,
  Building2, CalendarDays, AlertTriangle, XCircle,
  AlertCircle, PlusCircle, User, ChevronDown, ChevronUp,
  ExternalLink, FileText, Handshake, MessageSquareText,
} from 'lucide-react';

/* ── Category -> visual style (4 buckets per the Communication Hub spec) ── */
const CATEGORY_STYLES = {
  INTERVIEW_INVITE: { color: 'success', label: 'Interview Invite', icon: CheckCircle },
  ACTION_REQUIRED:   { color: 'warning', label: 'Action Required',  icon: AlertCircle },
  REJECTION:         { color: 'danger',  label: 'Rejection',        icon: XCircle     },
  OFFER:             { color: 'gray',    label: 'Other / Alert',    icon: Mail        },
  OTHER:             { color: 'gray',    label: 'Other / Alert',    icon: Mail        },
};
const styleFor = (category) => CATEGORY_STYLES[category] || CATEGORY_STYLES.OTHER;

/* ── Filter tabs ── */
const TABS = [
  { key: 'ALL',            label: 'All Emails'      },
  { key: 'INTERVIEWS',     label: 'Interviews'      },
  { key: 'ACTION_REQUIRED',label: 'Action Required' },
  { key: 'OUTREACH_SENT',  label: 'Outreach Sent'   },
];

/* ── Quick AI prompt presets for the draft composer ── */
const PRESETS = [
  { key: 'ACCEPT_INTERVIEW', label: 'Accept Interview',     icon: CheckCircle,
    type: 'FOLLOW_UP', notes: 'Warmly accept the interview invitation and confirm enthusiasm to move forward; ask for the next steps/scheduling details.' },
  { key: 'ASK_UPDATE',       label: 'Ask for Update',       icon: MessageSquareText,
    type: 'FOLLOW_UP', notes: 'Politely follow up asking for a status update on the application, expressing continued interest.' },
  { key: 'NEGOTIATE',        label: 'Negotiate Compensation', icon: Handshake,
    type: 'FOLLOW_UP', notes: 'Politely negotiate compensation/salary for this role while expressing continued strong interest in the position.' },
];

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
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [statusLoading, setStatusLoading] = useState(true);
  const [connected,     setConnected]     = useState(false);
  const [connecting,    setConnecting]    = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [emails,        setEmails]        = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [syncing,       setSyncing]       = useState(false);
  const [loadedOnce,    setLoadedOnce]    = useState(false);

  const [activeTab,     setActiveTab]     = useState('ALL');
  const [expandedId,    setExpandedId]    = useState(null);

  const [resumes,       setResumes]       = useState([]);
  const activeResume = resumes.find(r => r.is_active) || null;

  const [drawerOpen,  setDrawerOpen]  = useState(false);
  const [draftForm,   setDraftForm]   = useState({
    type: 'COLD_OUTREACH', recipient_email: '', job_title: '', company_name: '', context_notes: '',
  });
  const [generating,  setGenerating]  = useState(false);
  const [draft,       setDraft]       = useState(null); // { subject, body }
  const [saving,      setSaving]      = useState(false);
  const [sending,     setSending]     = useState(false);
  const [activePreset, setActivePreset] = useState(null);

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

  /* ── Load previously-synced emails from the DB (no Gmail round-trip) ── */
  const loadEmails = async () => {
    setEmailsLoading(true);
    try {
      const { data } = await emailAPI.list();
      if (isMountedRef.current) setEmails(data.emails || []);
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to load emails.');
    } finally {
      if (isMountedRef.current) {
        setEmailsLoading(false);
        setLoadedOnce(true);
      }
    }
  };

  useEffect(() => {
    if (connected) loadEmails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* ── Active resume (for outreach context) ── */
  useEffect(() => {
    resumeAPI.getAll()
      .then(({ data }) => { if (isMountedRef.current) setResumes(data || []); })
      .catch(() => {});
  }, []);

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
      setLoadedOnce(false);
      toast?.success('Gmail account disconnected.');
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to disconnect Gmail.');
    } finally {
      if (isMountedRef.current) setDisconnecting(false);
    }
  };

  /* ── Sync job emails from Gmail (upserts server-side), then reload from DB ── */
  const syncEmails = async () => {
    setSyncing(true);
    try {
      const { data } = await emailAPI.fetchJobEmails();
      if (data.classified === false) {
        toast?.warning(data.classification_error || 'Emails synced, but AI classification is unavailable right now.');
      } else {
        toast?.success(`Synced ${data.emails?.length || 0} job-related email${data.emails?.length === 1 ? '' : 's'}.`);
      }
      await loadEmails();
    } catch (e) {
      if (e.response?.status === 428) {
        toast?.error('Please connect your Gmail account first.');
      } else {
        toast?.error(e.response?.data?.message || 'Failed to sync emails.');
      }
    } finally {
      if (isMountedRef.current) setSyncing(false);
    }
  };

  /* ── Filtering ── */
  const filteredEmails = emails.filter(e => {
    if (activeTab === 'INTERVIEWS')      return e.category === 'INTERVIEW_INVITE';
    if (activeTab === 'ACTION_REQUIRED') return e.category === 'ACTION_REQUIRED';
    if (activeTab === 'OUTREACH_SENT')   return e.direction === 'OUTBOUND';
    return true;
  });

  /* ── Draft drawer ── */
  const openDraftDrawer = (email = null) => {
    setDraft(null);
    setActivePreset(null);
    if (email) {
      setDraftForm({
        type:            'FOLLOW_UP',
        recipient_email: extractEmailAddress(email.sender),
        job_title:       '',
        company_name:    email.company_name && email.company_name !== 'Unknown' ? email.company_name : '',
        context_notes:   email.summary ? `Regarding: ${email.summary}` : `Regarding: ${email.subject || ''}`,
      });
    } else {
      setDraftForm({ type: 'COLD_OUTREACH', recipient_email: '', job_title: '', company_name: '', context_notes: '' });
    }
    setDrawerOpen(true);
  };

  const generateDraft = async (overrideForm) => {
    const form = overrideForm || draftForm;
    if (!form.recipient_email) {
      toast?.error('Recipient email is required.');
      return;
    }
    setGenerating(true);
    try {
      const { data } = await emailAPI.generateDraft(form);
      setDraft({ subject: data.subject, body: data.body });
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to generate draft.');
    } finally {
      if (isMountedRef.current) setGenerating(false);
    }
  };

  const applyPreset = (preset) => {
    setActivePreset(preset.key);
    const nextForm = { ...draftForm, type: preset.type, context_notes: preset.notes };
    setDraftForm(nextForm);
    generateDraft(nextForm);
  };

  const saveToGmailDrafts = async () => {
    setSaving(true);
    try {
      await emailAPI.createDraft({ to: draftForm.recipient_email, subject: draft.subject, body: draft.body });
      toast?.success('Saved to Gmail Drafts!');
      setDrawerOpen(false);
      loadEmails();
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
      await emailAPI.sendReply({ to: draftForm.recipient_email, subject: draft.subject, body: draft.body });
      toast?.success('Email sent!');
      setDrawerOpen(false);
      loadEmails();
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
              AI Communication Hub
            </h1>
            <p style={{ fontSize:13, color:'var(--text-secondary)' }}>
              Track job-related emails automatically and draft AI-powered replies and outreach.
            </p>
          </div>
          {connected && (
            <Button variant="primary" size="sm" icon={<PlusCircle size={13} />} onClick={() => openDraftDrawer(null)}>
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
                  {loadedOnce ? `${emails.length} email${emails.length === 1 ? '' : 's'} tracked` : 'Loading your synced emails...'}
                </span>
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <Button variant="primary" size="sm" icon={<RefreshCw size={12} />} loading={syncing} onClick={syncEmails}>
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

        {/* ── Filter tabs + email feed ── */}
        {connected && (
          <Card className="anim-fadeInUp delay-2">
            <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom:16, borderBottom:'1px solid var(--border)', paddingBottom:14 }}>
              {TABS.map(tab => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  style={{
                    padding:      '7px 14px',
                    borderRadius: 8,
                    border:       'none',
                    cursor:       'pointer',
                    fontSize:     12.5,
                    fontWeight:   600,
                    background:   activeTab === tab.key ? 'var(--accent)' : 'var(--bg-elevated)',
                    color:        activeTab === tab.key ? '#fff' : 'var(--text-secondary)',
                    transition:   'all 0.15s',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {emailsLoading ? (
              <div style={{ display:'flex', justifyContent:'center', padding:40 }}>
                <Spinner size={28} thickness={3} />
              </div>
            ) : !loadedOnce ? (
              <EmptyState
                icon={<Mail size={22} />}
                title="Loading..."
                desc="Fetching your tracked emails."
              />
            ) : filteredEmails.length === 0 ? (
              <EmptyState
                icon="📭"
                title="No emails here"
                desc={emails.length === 0
                  ? 'Click "Sync Emails" above to fetch your latest job-related messages.'
                  : 'No emails match this filter yet.'}
              />
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {filteredEmails.map((email, i) => {
                  const isOutbound = email.direction === 'OUTBOUND';
                  const style = styleFor(email.category);
                  const Icon  = style.icon;
                  const key   = email.email_id ?? email.id ?? i;
                  const isExpanded = expandedId === key;
                  return (
                    <div
                      key={key}
                      className={`anim-fadeInUp delay-${Math.min(i + 1, 5)}`}
                      style={{
                        background:   'var(--bg-elevated)',
                        border:       '1px solid var(--border)',
                        borderRadius: 12,
                        padding:      '14px 16px',
                        display:      'flex',
                        flexDirection:'column',
                        gap:          8,
                        cursor:       'pointer',
                      }}
                      onClick={() => setExpandedId(isExpanded ? null : key)}
                    >
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12 }}>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ display:'flex', flexWrap:'wrap', alignItems:'center', gap:8, marginBottom:5 }}>
                            {isOutbound ? (
                              <Badge color="purple" size="sm">
                                <Send size={10} style={{ marginRight:2 }} /> Outreach Sent
                              </Badge>
                            ) : email.category && (
                              <Badge color={style.color} size="sm">
                                <Icon size={10} style={{ marginRight:2 }} /> {style.label}
                              </Badge>
                            )}
                            {email.company_name && email.company_name !== 'Unknown' && (
                              <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-secondary)' }}>
                                <Building2 size={11} /> {email.company_name}
                              </span>
                            )}
                            {(email.date || email.synced_at) && (
                              <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-muted)' }}>
                                <CalendarDays size={11} /> {formatDate(email.date || email.synced_at)}
                              </span>
                            )}
                            {email.linked_job_id && (
                              <button
                                onClick={(e) => { e.stopPropagation(); navigate('/proposals'); }}
                                style={{
                                  display:'flex', alignItems:'center', gap:4, fontSize:11, fontWeight:600,
                                  color:'var(--accent)', background:'none', border:'none', cursor:'pointer', padding:0,
                                }}
                                title={email.linked_job_title}
                              >
                                <ExternalLink size={11} /> View Linked Application
                              </button>
                            )}
                          </div>
                          <p style={{ fontSize:13, fontWeight:600, color:'var(--text-primary)', marginBottom:2 }}>
                            {email.subject || 'No subject'}
                          </p>
                          <p style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-muted)' }}>
                            <User size={11} /> {isOutbound ? `To: ${email.recipient || 'Unknown'}` : (email.sender || 'Unknown sender')}
                          </p>
                        </div>

                        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                          {!isOutbound && (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Sparkles size={12} />}
                              onClick={(e) => { e.stopPropagation(); openDraftDrawer(email); }}
                            >
                              Draft AI Response
                            </Button>
                          )}
                          {isExpanded ? <ChevronUp size={16} color="var(--text-muted)" /> : <ChevronDown size={16} color="var(--text-muted)" />}
                        </div>
                      </div>

                      {email.summary && (
                        <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.6, fontStyle:'italic' }}>
                          {email.summary}
                        </p>
                      )}

                      {isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            marginTop:8, padding:14, borderRadius:10,
                            background:'var(--bg-card)', border:'1px solid var(--border)',
                            fontSize:12.5, color:'var(--text-secondary)', lineHeight:1.8,
                            whiteSpace:'pre-wrap', maxHeight:320, overflowY:'auto',
                          }}
                        >
                          {email.body || email.snippet || 'No content available.'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}
      </div>

      {/* ── AI draft drawer ── */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={draft ? 'Review & Send' : 'Draft AI Response'}
        width={520}
      >
        {!draft ? (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            {draftForm.type === 'COLD_OUTREACH' && (
              activeResume ? (
                <div style={{
                  display:'flex', alignItems:'center', gap:8, padding:'8px 12px',
                  borderRadius:8, background:'rgba(16,185,129,0.08)', border:'1px solid rgba(16,185,129,0.2)',
                }}>
                  <FileText size={13} color="#10B981" />
                  <span style={{ fontSize:12, color:'var(--text-secondary)' }}>
                    Using resume: <strong style={{ color:'var(--text-primary)' }}>{getResumeDisplayName(activeResume)}</strong>
                  </span>
                </div>
              ) : (
                <div style={{
                  display:'flex', alignItems:'center', gap:8, padding:'8px 12px',
                  borderRadius:8, background:'rgba(245,158,11,0.08)', border:'1px solid rgba(245,158,11,0.2)',
                }}>
                  <AlertTriangle size={13} color="#F59E0B" />
                  <span style={{ fontSize:12, color:'var(--text-secondary)' }}>
                    No active resume set — the draft will be generated without resume context.
                  </span>
                </div>
              )
            )}

            <div>
              <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:8 }}>
                Quick Presets
              </label>
              <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                {PRESETS.map(preset => {
                  const PresetIcon = preset.icon;
                  return (
                    <Button
                      key={preset.key}
                      variant={activePreset === preset.key ? 'primary' : 'secondary'}
                      size="sm"
                      icon={<PresetIcon size={12} />}
                      loading={generating && activePreset === preset.key}
                      disabled={!draftForm.recipient_email}
                      onClick={() => applyPreset(preset)}
                    >
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
              {!draftForm.recipient_email && (
                <p style={{ fontSize:11, color:'var(--text-muted)', marginTop:6 }}>
                  Add a recipient email below to use a quick preset.
                </p>
              )}
            </div>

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

            <Button variant="primary" size="md" icon={<Sparkles size={13} />} loading={generating && !activePreset} onClick={() => generateDraft()}>
              Generate Draft
            </Button>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <Badge color="success" dot>AI Powered</Badge>
              <Button variant="ghost" size="sm" icon={<RefreshCw size={12} />} onClick={() => { setDraft(null); setActivePreset(null); }}>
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
                Send Email directly via Gmail
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </AppLayout>
  );
}

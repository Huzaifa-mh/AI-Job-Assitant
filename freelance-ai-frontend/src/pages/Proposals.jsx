import { useState, useEffect } from 'react';
import { jsPDF } from 'jspdf';
import { matchAPI, resumeAPI, proposalAPI, emailAPI } from '../services/api';
import { scoreColor, parseMissingSkills, truncate, getResumeDisplayName, getEmploymentTags } from '../utils/helpers';
import { useAuth } from '../context/AuthContext';
import AppLayout, { useAppToast } from '../components/layout/AppLayout';
import Card        from '../components/ui/Card';
import Button       from '../components/ui/Button';
import Badge        from '../components/ui/Badge';
import Spinner      from '../components/ui/Spinner';
import EmptyState   from '../components/ui/EmptyState';
import ProgressBar  from '../components/ui/ProgressBar';
import Modal        from '../components/ui/Modal';
import Drawer       from '../components/ui/Drawer';
import Input        from '../components/ui/Input';
import {
  Zap, Copy, Download, RefreshCw, CheckCircle,
  Sparkles, Mail, FileText, Star, Send,
  Building2, MapPin, DollarSign, AlertTriangle,
  Search, Trash2,
} from 'lucide-react';

const CONTENT_LABELS = {
  cover_letter:    'Cover Letter',
  proposal:        'Freelance Proposal',
  tailored_resume: 'Tailored Resume',
  application_kit: 'Email Application',
};

const CONTENT_BADGE_COLORS = {
  cover_letter:    'purple',
  proposal:        'purple',
  tailored_resume: 'blue',
  application_kit: 'success',
};

const FILTERS = [
  { key: 'all',    label: 'All Matched' },
  { key: 'strong', label: 'Strong Match (70%+)' },
  { key: 'remote', label: 'Remote' },
];

// draft/sent/archived match the dropdown exactly; 'interviewing' is also a
// valid backend status (set by future integrations) so it's rendered too.
const STATUS_META = {
  draft:        { label: 'Draft',        emoji: '🟡', color: 'warning' },
  sent:         { label: 'Sent / Applied', emoji: '🟢', color: 'success' },
  interviewing: { label: 'Interviewing', emoji: '🔵', color: 'blue'    },
  archived:     { label: 'Archived',     emoji: '⚪', color: 'gray'    },
};
const STATUS_OPTIONS = ['draft', 'sent', 'interviewing', 'archived'];

const HISTORY_CATEGORY_FILTERS = [
  { key: 'all',             label: 'All' },
  { key: 'cover_letter',    label: 'Cover Letters' },
  { key: 'tailored_resume', label: 'Tailored Resumes' },
  { key: 'application_kit', label: 'Email Apps' },
];

const HISTORY_STATUS_FILTERS = [
  { key: 'all',   label: 'All Statuses' },
  { key: 'draft', label: 'Drafts Only' },
  { key: 'sent',  label: 'Sent Only' },
];

// Proposals.proposal_text stores plain text for cover_letter/proposal items
// and a JSON payload for tailored_resume ({tailored_resume, injected_keywords})
// / application_kit ({to, subject, body}) items.
const tryParseJSON = (text) => {
  try { return JSON.parse(text); }
  catch { return null; }
};

// Renders any history item's content as plain text, for Copy and PDF export.
const historyItemPlainText = (item) => {
  if (item.proposal_type === 'tailored_resume') {
    const t = tryParseJSON(item.proposal_text)?.tailored_resume;
    if (!t) return item.proposal_text;
    const parts = [];
    if (t.summary) parts.push(`Summary:\n${t.summary}`);
    if (t.skills?.length) parts.push(`Skills:\n${t.skills.join(', ')}`);
    if (t.experience?.length) {
      parts.push(`Experience:\n${t.experience.map(e =>
        `${e.title || ''}${e.company ? ' · ' + e.company : ''}\n${(e.bullets || []).map(b => `- ${b}`).join('\n')}`
      ).join('\n\n')}`);
    }
    if (t.education?.length) parts.push(`Education:\n${t.education.join(', ')}`);
    return parts.join('\n\n');
  }
  if (item.proposal_type === 'application_kit') {
    const parsed = tryParseJSON(item.proposal_text);
    if (!parsed) return item.proposal_text;
    return `To: ${parsed.to}\nSubject: ${parsed.subject}\n\n${parsed.body}`;
  }
  return item.proposal_text;
};

// Best-effort recruiter/company email extraction from a job description —
// no recruiter_email column exists on RapidAPI/JSearch-sourced jobs, so this
// is a pre-fill convenience only; the field always stays user-editable.
const parseRecruiterEmail = (description = '') => {
  const match = description.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0] : '';
};

// Renders a structured tailored-resume payload ({summary, skills, experience, education})
// into a jsPDF document — mirrors the plain-text downloadPdf() pattern below, just with
// section layout instead of a single text block.
const renderTailoredResumePdf = (tailored, job) => {
  const doc = new jsPDF();
  let y = 20;

  doc.setFontSize(16);
  doc.text(job?.title ? `Tailored Resume — ${job.title}` : 'Tailored Resume', 15, y);
  y += 10;
  doc.setFontSize(11);

  const addSection = (heading, lines) => {
    if (!lines || !lines.length) return;
    if (y > 270) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'bold');
    doc.text(heading, 15, y);
    y += 6;
    doc.setFont(undefined, 'normal');
    lines.forEach(line => {
      const wrapped = doc.splitTextToSize(line, 180);
      if (y + wrapped.length * 6 > 280) { doc.addPage(); y = 20; }
      doc.text(wrapped, 15, y);
      y += wrapped.length * 6;
    });
    y += 4;
  };

  if (tailored.summary) addSection('Summary', [tailored.summary]);
  if (tailored.skills?.length) addSection('Skills', [tailored.skills.join(', ')]);

  if (tailored.experience?.length) {
    if (y > 270) { doc.addPage(); y = 20; }
    doc.setFont(undefined, 'bold');
    doc.text('Experience', 15, y);
    y += 6;
    doc.setFont(undefined, 'normal');

    tailored.experience.forEach(exp => {
      if (y > 270) { doc.addPage(); y = 20; }
      doc.setFont(undefined, 'bold');
      doc.text(`${exp.title || ''}${exp.company ? ' · ' + exp.company : ''}`, 15, y);
      y += 6;
      doc.setFont(undefined, 'normal');
      if (exp.dates) {
        doc.setFontSize(9);
        doc.text(exp.dates, 15, y);
        doc.setFontSize(11);
        y += 5;
      }
      (exp.bullets || []).forEach(b => {
        const wrapped = doc.splitTextToSize(`• ${b}`, 175);
        if (y + wrapped.length * 6 > 280) { doc.addPage(); y = 20; }
        doc.text(wrapped, 18, y);
        y += wrapped.length * 6;
      });
      y += 4;
    });
  }

  if (tailored.education?.length) addSection('Education', tailored.education);

  return doc;
};

const buildResumeFilename = (job, userName) =>
  `${(job?.title || 'Job').replace(/\s+/g, '_')}_${(userName || 'User').replace(/\s+/g, '_')}_Resume.pdf`;

export default function Proposals() {
  const toast = useAppToast();
  const { user } = useAuth();

  const [topMatches,     setTopMatches]     = useState([]);
  const [resumes,        setResumes]        = useState([]);
  const [savedProposals, setSavedProposals] = useState([]);
  const [loading,        setLoading]        = useState(true);
  const [activeTab,      setActiveTab]      = useState('generate'); // 'generate' | 'history'
  const [activeFilter,   setActiveFilter]   = useState('all');      // 'all' | 'strong' | 'remote'

  const [modalOpen,       setModalOpen]       = useState(false);
  const [modalJob,        setModalJob]        = useState(null);
  const [modalType,       setModalType]       = useState(null);
  const [modalContent,    setModalContent]    = useState('');
  const [modalGenerating, setModalGenerating] = useState(false);
  const [saving,          setSaving]          = useState(false);
  const [copied,          setCopied]          = useState(false);

  // job_id -> generated cover letter text / tailored resume payload, cached so the
  // Email Application modal doesn't have to regenerate content the user already made.
  const [coverLetterByJob, setCoverLetterByJob] = useState({});
  const [tailoredByJob,    setTailoredByJob]    = useState({});

  const [tailorModalOpen, setTailorModalOpen] = useState(false);
  const [tailorJob,       setTailorJob]       = useState(null);
  const [tailorLoading,   setTailorLoading]   = useState(false);

  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailJob,       setEmailJob]       = useState(null);
  const [emailForm,      setEmailForm]      = useState({ to: '', subject: '', body: '' });
  const [emailPreparing, setEmailPreparing] = useState(false);
  const [emailSending,   setEmailSending]   = useState(false);

  // History tab — search/filter toolbar, preview drawer, delete confirmation
  const [historySearch,   setHistorySearch]   = useState('');
  const [historyCategory, setHistoryCategory] = useState('all');
  const [historyStatus,   setHistoryStatus]   = useState('all');
  const [previewItem,     setPreviewItem]     = useState(null);
  const [deleteTarget,    setDeleteTarget]    = useState(null);
  const [deletingId,      setDeletingId]      = useState(null);
  const [statusUpdatingId,setStatusUpdatingId]= useState(null);

  useEffect(() => {
    Promise.all([
      matchAPI.getTop().catch(()      => ({ data: [] })),
      resumeAPI.getAll().catch(()     => ({ data: [] })),
      proposalAPI.getMyProposals().catch(() => ({ data: [] })),
    ]).then(([m, r, p]) => {
      setTopMatches(m.data || []);
      setResumes(r.data    || []);
      setSavedProposals(p.data || []);
    }).finally(() => setLoading(false));
  }, []);

  const activeResume = resumes.find(r => r.is_active);

  const refreshHistory = async () => {
    const { data } = await proposalAPI.getMyProposals();
    setSavedProposals(data || []);
  };

  const filteredMatches = topMatches.filter(job => {
    if (activeFilter === 'strong') return job.match_score >= 70;
    if (activeFilter === 'remote') return getEmploymentTags(job).includes('Remote');
    return true;
  });

  const generate = async (job, content_type) => {
    if (!activeResume) {
      toast?.error('No active resume selected. Please select or upload a resume to continue.');
      return;
    }
    setModalJob(job);
    setModalType(content_type);
    setModalContent('');
    setCopied(false);
    setModalOpen(true);
    setModalGenerating(true);
    try {
      const { data } = await proposalAPI.generate({
        job_id: job.job_id,
        content_type,
      });
      setModalContent(data.content);
      if (content_type === 'cover_letter') {
        setCoverLetterByJob(prev => ({ ...prev, [job.job_id]: data.content }));
      }
      toast?.success('✅ Generated!');
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Generation failed.');
      setModalOpen(false);
    } finally {
      setModalGenerating(false);
    }
  };

  const ensureCoverLetter = async (job) => {
    if (coverLetterByJob[job.job_id]) return coverLetterByJob[job.job_id];
    const { data } = await proposalAPI.generate({ job_id: job.job_id, content_type: 'cover_letter' });
    setCoverLetterByJob(prev => ({ ...prev, [job.job_id]: data.content }));
    return data.content;
  };

  const ensureTailoredResume = async (job) => {
    if (tailoredByJob[job.job_id]) return tailoredByJob[job.job_id];
    const { data } = await resumeAPI.tailor({ job_id: job.job_id });
    setTailoredByJob(prev => ({ ...prev, [job.job_id]: data }));

    // Persist to history so it shows up under the Tailored Resumes filter —
    // best-effort: a save failure shouldn't block the tailoring flow itself.
    try {
      await proposalAPI.save({
        job_id:        job.job_id,
        proposal_type: 'tailored_resume',
        proposal_text: JSON.stringify(data),
      });
      refreshHistory();
    } catch {
      // non-fatal — the tailored content is still usable this session
    }

    return data;
  };

  const openTailorModal = async (job) => {
    if (!activeResume) {
      toast?.error('No active resume selected. Please select or upload a resume to continue.');
      return;
    }
    setTailorJob(job);
    setTailorModalOpen(true);
    if (tailoredByJob[job.job_id]) return;
    setTailorLoading(true);
    try {
      await ensureTailoredResume(job);
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Resume tailoring failed.');
      setTailorModalOpen(false);
    } finally {
      setTailorLoading(false);
    }
  };

  const downloadTailoredPdf = () => {
    const tailored = tailoredByJob[tailorJob?.job_id]?.tailored_resume;
    if (!tailored) return;
    const doc = renderTailoredResumePdf(tailored, tailorJob);
    doc.save(buildResumeFilename(tailorJob, user?.full_name));
  };

  const openEmailModal = async (job) => {
    if (!activeResume) {
      toast?.error('No active resume selected. Please select or upload a resume to continue.');
      return;
    }
    setEmailJob(job);
    setEmailForm({
      to:      parseRecruiterEmail(job.description || ''),
      subject: `Application for ${job.title} at ${job.company}`,
      body:    coverLetterByJob[job.job_id] || '',
    });
    setEmailModalOpen(true);
    setEmailPreparing(true);
    try {
      const [coverLetter] = await Promise.all([
        ensureCoverLetter(job),
        ensureTailoredResume(job).catch(() => null), // best-effort — don't block the email flow if tailoring fails
      ]);
      setEmailForm(f => ({ ...f, body: f.body || coverLetter }));
    } catch {
      toast?.error('Could not auto-draft the cover letter — you can still write one manually.');
    } finally {
      setEmailPreparing(false);
    }
  };

  const sendApplication = async () => {
    if (!emailForm.to) {
      toast?.error('Please enter a recipient email.');
      return;
    }
    setEmailSending(true);
    try {
      const attachments = [];

      const tailored = tailoredByJob[emailJob.job_id]?.tailored_resume;
      if (tailored) {
        const resumeDoc = renderTailoredResumePdf(tailored, emailJob);
        attachments.push({
          filename: buildResumeFilename(emailJob, user?.full_name),
          base64:   resumeDoc.output('datauristring').split(',')[1],
        });
      }

      if (emailForm.body) {
        const coverDoc = new jsPDF();
        const lines = coverDoc.splitTextToSize(emailForm.body, 180);
        coverDoc.setFontSize(11);
        coverDoc.text(lines, 15, 20);
        attachments.push({
          filename: 'Cover_Letter.pdf',
          base64:   coverDoc.output('datauristring').split(',')[1],
        });
      }

      await emailAPI.sendApplication({
        job_id:  emailJob.job_id,
        to:      emailForm.to,
        subject: emailForm.subject,
        body:    emailForm.body,
        attachments,
      });

      try {
        await proposalAPI.save({
          job_id:        emailJob.job_id,
          proposal_type: 'application_kit',
          proposal_text: JSON.stringify({ to: emailForm.to, subject: emailForm.subject, body: emailForm.body }),
          status:        'sent',
        });
        refreshHistory();
      } catch {
        // non-fatal — the email itself already went out successfully
      }

      toast?.success('Application sent!');
      setEmailModalOpen(false);
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to send application.');
    } finally {
      setEmailSending(false);
    }
  };

  const copyContent = () => {
    navigator.clipboard.writeText(modalContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast?.success('Copied to clipboard!');
  };

  const saveContent = async () => {
    setSaving(true);
    try {
      await proposalAPI.save({
        job_id:        modalJob.job_id,
        proposal_type: modalType,
        proposal_text: modalContent,
      });
      toast?.success('Saved!');
      await refreshHistory();
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const downloadPdf = () => {
    const doc = new jsPDF();
    const lines = doc.splitTextToSize(modalContent, 180);
    doc.setFontSize(11);
    doc.text(lines, 15, 20);
    doc.save(`${modalType}-${(modalJob?.company || 'proposal').replace(/\s+/g, '_')}.pdf`);
  };

  const filteredHistory = savedProposals.filter(p => {
    const q = historySearch.trim().toLowerCase();
    if (q && !`${p.job_title} ${p.company_name}`.toLowerCase().includes(q)) return false;

    if (historyCategory === 'cover_letter' && !['cover_letter', 'proposal'].includes(p.proposal_type)) return false;
    if (historyCategory !== 'all' && historyCategory !== 'cover_letter' && p.proposal_type !== historyCategory) return false;

    if (historyStatus !== 'all' && p.status !== historyStatus) return false;
    return true;
  });

  const downloadHistoryPdf = (item) => {
    if (item.proposal_type === 'tailored_resume') {
      const tailored = tryParseJSON(item.proposal_text)?.tailored_resume;
      if (!tailored) { toast?.error('Could not read this tailored resume.'); return; }
      const doc = renderTailoredResumePdf(tailored, { title: item.job_title });
      doc.save(buildResumeFilename({ title: item.job_title }, user?.full_name));
      return;
    }
    const doc = new jsPDF();
    const lines = doc.splitTextToSize(historyItemPlainText(item), 180);
    doc.setFontSize(11);
    doc.text(lines, 15, 20);
    doc.save(`${item.proposal_type}-${(item.company_name || 'application').replace(/\s+/g, '_')}.pdf`);
  };

  const changeHistoryStatus = async (item, status) => {
    setStatusUpdatingId(item.proposal_id);
    try {
      await proposalAPI.updateStatus(item.proposal_id, status);
      setSavedProposals(list => list.map(p => p.proposal_id === item.proposal_id ? { ...p, status } : p));
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Status update failed.');
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const confirmDeleteHistoryItem = async () => {
    if (!deleteTarget) return;
    setDeletingId(deleteTarget.proposal_id);
    try {
      await proposalAPI.remove(deleteTarget.proposal_id);
      setSavedProposals(list => list.filter(p => p.proposal_id !== deleteTarget.proposal_id));
      toast?.success('Deleted.');
      setDeleteTarget(null);
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Delete failed.');
    } finally {
      setDeletingId(null);
    }
  };

  // Reopens the Email Application modal pre-filled from a saved history item —
  // works for application_kit records (to/subject/body) and cover_letter records
  // (used as the body of a fresh application).
  const resendFromHistory = (item) => {
    const parsed = tryParseJSON(item.proposal_text) || {};
    const job = { job_id: item.job_id, title: item.job_title, company: item.company_name, description: '' };

    setEmailJob(job);
    setEmailForm({
      to:      parsed.to || '',
      subject: parsed.subject || `Application for ${item.job_title} at ${item.company_name}`,
      body:    parsed.body || (item.proposal_type === 'cover_letter' ? item.proposal_text : ''),
    });

    if (item.proposal_type === 'tailored_resume' && parsed.tailored_resume) {
      setTailoredByJob(prev => ({ ...prev, [item.job_id]: parsed }));
    }
    if (parsed.body) {
      setCoverLetterByJob(prev => ({ ...prev, [item.job_id]: parsed.body }));
    } else if (item.proposal_type === 'cover_letter') {
      setCoverLetterByJob(prev => ({ ...prev, [item.job_id]: item.proposal_text }));
    }

    setEmailModalOpen(true);
  };

  const TABS = [
    { key:'generate', label:'Generate',      icon: Zap      },
    { key:'history',  label:`History (${savedProposals.length})`, icon: FileText },
  ];

  const tailoredResult = tailoredByJob[tailorJob?.job_id];
  const emailResumeReady = !!tailoredByJob[emailJob?.job_id];
  const emailCoverLetterReady = !!emailForm.body;

  return (
    <AppLayout>
      <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

        {/* Header */}
        <div className="anim-fadeInUp">
          <h1 style={{ fontSize:22, fontWeight:700, color:'var(--text-primary)', marginBottom:4 }}>
            Application Studio
          </h1>
          <p style={{ fontSize:13, color:'var(--text-secondary)' }}>
            Generate job-tailored resumes, cover letters, and one-click email applications.
          </p>
        </div>

        {/* Tabs */}
        <div style={{ display:'flex', gap:4, background:'var(--bg-card)', border:'1px solid var(--border)', borderRadius:12, padding:4, width:'fit-content' }}>
          {TABS.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setActiveTab(key)} style={{
              display:'flex', alignItems:'center', gap:7,
              padding:'8px 16px', borderRadius:9, border:'none', cursor:'pointer',
              fontSize:13, fontWeight: activeTab===key ? 600 : 400,
              color:      activeTab===key ? 'white' : 'var(--text-secondary)',
              background: activeTab===key ? 'linear-gradient(135deg,#6366F1,#8B5CF6)' : 'transparent',
              transition: 'all 0.18s',
            }}>
              <Icon size={13}/>{label}
            </button>
          ))}
        </div>

        {/* Generate tab */}
        {activeTab === 'generate' && (
          <div className="anim-fadeIn">
            <Card>
              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16, flexWrap:'wrap' }}>
                <Star size={15} color="#F59E0B" fill="#F59E0B" />
                <p style={{ fontWeight:600, fontSize:15, color:'var(--text-primary)' }}>
                  Matched Jobs
                </p>
                <Badge color="warning">{filteredMatches.length} Matched Jobs</Badge>
              </div>

              {/* Quick filter chips */}
              <div style={{ display:'flex', gap:8, marginBottom:14, flexWrap:'wrap' }}>
                {FILTERS.map(({ key, label }) => (
                  <Button
                    key={key}
                    variant={activeFilter === key ? 'primary' : 'ghost'}
                    size="sm"
                    onClick={() => setActiveFilter(key)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {activeResume ? (
                <div style={{ display:'flex', alignItems:'center', gap:8, background:'rgba(16,185,129,0.08)', border:'1px solid rgba(16,185,129,0.2)', borderRadius:10, padding:'10px 14px', marginBottom:14 }}>
                  <FileText size={13} color="#10B981" />
                  <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
                    Using Active Resume: <strong style={{ color:'var(--text-primary)' }}>{getResumeDisplayName(activeResume)}</strong>
                  </p>
                </div>
              ) : (
                <div style={{ display:'flex', alignItems:'center', gap:8, background:'rgba(245,158,11,0.08)', border:'1px solid rgba(245,158,11,0.2)', borderRadius:10, padding:'10px 14px', marginBottom:14 }}>
                  <AlertTriangle size={13} color="#F59E0B" />
                  <p style={{ fontSize:12, color:'var(--badge-warning-text)' }}>
                    No active resume selected. Please select or upload a resume to continue matching.
                  </p>
                </div>
              )}

              {loading ? (
                <div style={{ display:'flex', justifyContent:'center', padding:32 }}>
                  <Spinner />
                </div>
              ) : topMatches.length === 0 ? (
                <EmptyState
                  icon="🎯"
                  title="No matches yet"
                  desc="Upload a resume and run job matching to generate proposals."
                />
              ) : filteredMatches.length === 0 ? (
                <EmptyState
                  icon="🔍"
                  title="No jobs match this filter"
                  desc="Try a different quick filter above."
                />
              ) : (
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(340px, 1fr))', gap:14 }}>
                  {filteredMatches.map((job, i) => {
                    const matchedSkills = parseMissingSkills(job.matched_skills);
                    const missingSkills = parseMissingSkills(job.missing_skills);
                    return (
                      <div
                        key={job.job_id}
                        className={`anim-fadeInUp delay-${Math.min(i+1,5)}`}
                        style={{
                          background:   'var(--bg-elevated)',
                          border:       '1px solid var(--border)',
                          borderRadius: 12, padding:'16px 18px',
                          display:'flex', flexDirection:'column', gap:12,
                        }}
                      >
                        {/* Header row */}
                        <div style={{ display:'flex', alignItems:'flex-start', gap:10 }}>
                          {job.company_logo ? (
                            <img src={job.company_logo} alt="" width={36} height={36}
                              style={{ borderRadius:8, objectFit:'cover', flexShrink:0 }} />
                          ) : (
                            <div style={{
                              width:36, height:36, borderRadius:8, flexShrink:0,
                              background:'rgba(99,102,241,0.1)',
                              display:'flex', alignItems:'center', justifyContent:'center',
                            }}>
                              <Building2 size={16} color="var(--primary)" />
                            </div>
                          )}

                          <div style={{ flex:1, minWidth:0 }}>
                            <p style={{ fontSize:14, fontWeight:600, color:'var(--text-primary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                              {job.title}
                            </p>
                            <p style={{ fontSize:12, color:'var(--text-secondary)' }}>{job.company}</p>
                          </div>

                          <span style={{ fontSize:14, fontWeight:700, color:scoreColor(job.match_score), flexShrink:0 }}>
                            {job.match_score}%
                          </span>
                        </div>

                        <ProgressBar value={job.match_score} color="auto" showValue={false} height={4} />

                        {/* Meta row */}
                        <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
                          <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:11, color:'var(--text-secondary)' }}>
                            <MapPin size={11} /> {job.location}
                          </span>
                          {job.employment_type && <Badge color="blue" size="sm">{job.employment_type}</Badge>}
                          {job.salary && (
                            <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--text-secondary)' }}>
                              <DollarSign size={11} /> {job.salary}
                            </span>
                          )}
                        </div>

                        {/* Skills */}
                        {(matchedSkills.length > 0 || missingSkills.length > 0) && (
                          <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                            {matchedSkills.slice(0,4).map(s => <Badge key={`m-${s}`} color="success" size="sm">{s}</Badge>)}
                            {missingSkills.slice(0,4).map(s => <Badge key={`x-${s}`} color="danger" size="sm">{s}</Badge>)}
                          </div>
                        )}

                        {/* Description */}
                        <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.6 }}>
                          {truncate(job.description_preview, 140)}
                        </p>

                        {/* Actions */}
                        <div style={{ display:'flex', gap:8, marginTop:'auto', flexWrap:'wrap' }}>
                          <Button
                            variant="primary" size="sm" fullWidth
                            icon={<Mail size={12}/>}
                            onClick={() => generate(job, 'cover_letter')}
                          >
                            Cover Letter
                          </Button>
                          <Button
                            variant="secondary" size="sm" fullWidth
                            icon={<Sparkles size={12}/>}
                            onClick={() => openTailorModal(job)}
                          >
                            Tailor Resume
                          </Button>
                          <Button
                            variant="ghost" size="sm" fullWidth
                            icon={<Send size={12}/>}
                            onClick={() => openEmailModal(job)}
                          >
                            Email Recruiter
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* History tab */}
        {activeTab === 'history' && (
          <div className="anim-fadeIn">
            {savedProposals.length === 0 ? (
              <Card><EmptyState icon="📝" title="No proposals yet" desc="Generate your first proposal or cover letter from the matched jobs." action={<Button variant="primary" size="sm" onClick={() => setActiveTab('generate')}>Generate Now</Button>} /></Card>
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:14 }}>

                {/* Search & filter toolbar */}
                <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                  <Input
                    placeholder="Search by job title or company..."
                    icon={<Search size={14} />}
                    value={historySearch}
                    onChange={e => setHistorySearch(e.target.value)}
                  />
                  <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
                    {HISTORY_CATEGORY_FILTERS.map(({ key, label }) => (
                      <Button key={key} variant={historyCategory === key ? 'primary' : 'ghost'} size="sm"
                        onClick={() => setHistoryCategory(key)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                  <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
                    {HISTORY_STATUS_FILTERS.map(({ key, label }) => (
                      <Button key={key} variant={historyStatus === key ? 'secondary' : 'ghost'} size="sm"
                        onClick={() => setHistoryStatus(key)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>

                {filteredHistory.length === 0 ? (
                  <Card><EmptyState icon="🔍" title="No history items match" desc="Try a different search term or filter." /></Card>
                ) : (
                  filteredHistory.map((p, i) => {
                    const canDownload = ['cover_letter', 'proposal', 'tailored_resume'].includes(p.proposal_type);
                    const canResend = p.status !== 'archived';

                    return (
                      <Card key={p.proposal_id} hover className={`anim-fadeInUp delay-${Math.min(i+1,5)}`}
                        onClick={() => setPreviewItem(p)}>
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:10, gap:10, flexWrap:'wrap' }}>
                          <div>
                            <p style={{ fontSize:14, fontWeight:600, color:'var(--text-primary)', marginBottom:3 }}>{p.job_title}</p>
                            <p style={{ fontSize:12, color:'var(--text-secondary)' }}>{p.company_name}</p>
                          </div>

                          <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }} onClick={e => e.stopPropagation()}>
                            <Badge color={CONTENT_BADGE_COLORS[p.proposal_type] || 'purple'}>
                              {CONTENT_LABELS[p.proposal_type] || p.proposal_type}
                            </Badge>

                            {/* Interactive status dropdown */}
                            <select
                              value={p.status}
                              disabled={statusUpdatingId === p.proposal_id}
                              onChange={e => changeHistoryStatus(p, e.target.value)}
                              style={{
                                background:  'var(--bg-elevated)',
                                border:      '1px solid var(--border-light)',
                                borderRadius:8, padding:'4px 8px', fontSize:11,
                                color:       'var(--text-primary)', outline:'none',
                                cursor:      'pointer',
                              }}
                            >
                              {STATUS_OPTIONS.map(s => (
                                <option key={s} value={s}>{STATUS_META[s].emoji} {STATUS_META[s].label}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.7, display:'-webkit-box', WebkitLineClamp:3, WebkitBoxOrient:'vertical', overflow:'hidden', marginBottom:12 }}>
                          {truncate(historyItemPlainText(p), 220)}
                        </p>

                        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }} onClick={e => e.stopPropagation()}>
                          <Button variant="ghost" size="sm" icon={<Copy size={11}/>}
                            onClick={() => { navigator.clipboard.writeText(historyItemPlainText(p)); toast?.success('Copied!'); }}>
                            Copy
                          </Button>
                          {canDownload && (
                            <Button variant="ghost" size="sm" icon={<Download size={11}/>} onClick={() => downloadHistoryPdf(p)}>
                              Download PDF
                            </Button>
                          )}
                          {canResend && (
                            <Button variant="ghost" size="sm" icon={<Send size={11}/>} onClick={() => resendFromHistory(p)}>
                              Resend Email
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" icon={<Trash2 size={11}/>} onClick={() => setDeleteTarget(p)}>
                            Delete
                          </Button>
                        </div>
                      </Card>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Generated content modal (Cover Letter / saved Proposal history) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={modalJob ? `${CONTENT_LABELS[modalType]} · ${modalJob.title}` : ''}
      >
        {modalGenerating ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:20, padding:'32px 0' }}>
            <div style={{
              width:64, height:64, borderRadius:16,
              background:'rgba(99,102,241,0.1)',
              display:'flex', alignItems:'center', justifyContent:'center',
              animation:'pulse 2s ease-in-out infinite',
            }}>
              <Sparkles size={28} color="var(--primary)" />
            </div>
            <div style={{ textAlign:'center' }}>
              <p style={{ fontSize:15, fontWeight:600, color:'var(--text-primary)', marginBottom:6 }}>
                AI is crafting your {CONTENT_LABELS[modalType]?.toLowerCase()}...
              </p>
              <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
                Analyzing job requirements and your resume skills
              </p>
            </div>
            <div style={{ display:'flex', gap:6 }}>
              {[0,1,2].map(i => (
                <div key={i} style={{
                  width:9, height:9, borderRadius:'50%', background:'var(--primary)',
                  animation:`typingDot 1.2s ease ${i*0.2}s infinite`,
                }}/>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <Badge color="success" dot>AI Powered</Badge>
              <Button variant="ghost" size="sm" icon={<RefreshCw size={12}/>}
                onClick={() => modalJob && generate(modalJob, modalType)}>
                Regenerate
              </Button>
            </div>

            <textarea
              value={modalContent}
              onChange={e => setModalContent(e.target.value)}
              style={{
                width:'100%', minHeight:320,
                background:'var(--bg-elevated)', border:'1px solid var(--border)',
                borderRadius:10, padding:14, color:'var(--text-primary)',
                fontSize:13, lineHeight:1.8, resize:'vertical',
                outline:'none', fontFamily:'var(--font)',
              }}
            />

            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <Button variant="secondary" size="sm" icon={copied ? <CheckCircle size={12}/> : <Copy size={12}/>} onClick={copyContent}>
                {copied ? 'Copied!' : 'Copy'}
              </Button>
              <Button variant="secondary" size="sm" icon={<Download size={12}/>} onClick={downloadPdf}>
                Download PDF
              </Button>
              <Button variant="primary" size="sm" loading={saving} icon={<CheckCircle size={12}/>} onClick={saveContent}>
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Tailored Resume modal */}
      <Modal
        open={tailorModalOpen}
        onClose={() => setTailorModalOpen(false)}
        title={tailorJob ? `Tailored Resume · ${tailorJob.title}` : ''}
      >
        {tailorLoading ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:20, padding:'32px 0' }}>
            <div style={{
              width:64, height:64, borderRadius:16,
              background:'rgba(99,102,241,0.1)',
              display:'flex', alignItems:'center', justifyContent:'center',
              animation:'pulse 2s ease-in-out infinite',
            }}>
              <Sparkles size={28} color="var(--primary)" />
            </div>
            <div style={{ textAlign:'center' }}>
              <p style={{ fontSize:15, fontWeight:600, color:'var(--text-primary)', marginBottom:6 }}>
                Tailoring your resume for this role...
              </p>
              <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
                Weaving in missing keywords from the job description
              </p>
            </div>
          </div>
        ) : tailoredResult ? (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:8 }}>
              <Badge color="success" dot>AI Powered · ATS Optimized</Badge>
              <Button variant="ghost" size="sm" icon={<RefreshCw size={12}/>}
                onClick={() => {
                  setTailoredByJob(prev => { const next = { ...prev }; delete next[tailorJob.job_id]; return next; });
                  openTailorModal(tailorJob);
                }}>
                Regenerate
              </Button>
            </div>

            {tailoredResult.injected_keywords?.length > 0 && (
              <div>
                <p style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', marginBottom:6 }}>
                  Injected keywords
                </p>
                <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                  {tailoredResult.injected_keywords.map(k => <Badge key={k} color="success" size="sm">{k}</Badge>)}
                </div>
              </div>
            )}

            <div style={{
              background:'var(--bg-elevated)', border:'1px solid var(--border)',
              borderRadius:10, padding:14, maxHeight:360, overflowY:'auto',
              fontSize:13, lineHeight:1.7, color:'var(--text-primary)',
            }}>
              {tailoredResult.tailored_resume?.summary && (
                <>
                  <p style={{ fontWeight:600, marginBottom:4 }}>Summary</p>
                  <p style={{ marginBottom:14, color:'var(--text-secondary)' }}>{tailoredResult.tailored_resume.summary}</p>
                </>
              )}
              {tailoredResult.tailored_resume?.skills?.length > 0 && (
                <>
                  <p style={{ fontWeight:600, marginBottom:4 }}>Skills</p>
                  <p style={{ marginBottom:14, color:'var(--text-secondary)' }}>{tailoredResult.tailored_resume.skills.join(', ')}</p>
                </>
              )}
              {tailoredResult.tailored_resume?.experience?.length > 0 && (
                <>
                  <p style={{ fontWeight:600, marginBottom:4 }}>Experience</p>
                  {tailoredResult.tailored_resume.experience.map((exp, idx) => (
                    <div key={idx} style={{ marginBottom:12 }}>
                      <p style={{ fontWeight:500 }}>{exp.title}{exp.company ? ` · ${exp.company}` : ''}</p>
                      {exp.dates && <p style={{ fontSize:11, color:'var(--text-muted)' }}>{exp.dates}</p>}
                      <ul style={{ margin:'4px 0 0 18px', color:'var(--text-secondary)' }}>
                        {(exp.bullets || []).map((b, bi) => <li key={bi}>{b}</li>)}
                      </ul>
                    </div>
                  ))}
                </>
              )}
              {tailoredResult.tailored_resume?.education?.length > 0 && (
                <>
                  <p style={{ fontWeight:600, marginBottom:4 }}>Education</p>
                  <p style={{ color:'var(--text-secondary)' }}>{tailoredResult.tailored_resume.education.join(', ')}</p>
                </>
              )}
            </div>

            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <Button variant="primary" size="sm" icon={<Download size={12}/>} onClick={downloadTailoredPdf}>
                Download PDF
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Email Application modal */}
      <Modal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        title={emailJob ? `Email Recruiter · ${emailJob.title}` : ''}
        maxWidth={620}
      >
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <Input
            label="Recruiter / Company Email"
            required
            value={emailForm.to}
            onChange={e => setEmailForm(f => ({ ...f, to: e.target.value }))}
            placeholder="recruiter@company.com"
            icon={<Mail size={14} />}
          />
          <Input
            label="Subject"
            value={emailForm.subject}
            onChange={e => setEmailForm(f => ({ ...f, subject: e.target.value }))}
          />
          <div>
            <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
              Body {emailPreparing && <span style={{ color:'var(--text-muted)', fontWeight:400 }}>· drafting cover letter...</span>}
            </label>
            <textarea
              value={emailForm.body}
              onChange={e => setEmailForm(f => ({ ...f, body: e.target.value }))}
              placeholder={emailPreparing ? 'Generating a tailored cover letter for this job...' : 'Write your application message...'}
              style={{
                width:'100%', minHeight:220, background:'var(--bg-elevated)',
                border:'1px solid var(--border-light)', borderRadius:10, padding:14,
                color:'var(--text-primary)', fontSize:13, lineHeight:1.8,
                resize:'vertical', outline:'none', fontFamily:'var(--font)',
              }}
            />
          </div>

          {/* Attachment badges */}
          <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
            <Badge color={emailResumeReady ? 'success' : 'warning'} dot>
              {emailResumeReady ? '✓ ' : '… '}Tailored_Resume.pdf
            </Badge>
            <Badge color={emailCoverLetterReady ? 'success' : 'warning'} dot>
              {emailCoverLetterReady ? '✓ ' : '… '}Cover_Letter.pdf
            </Badge>
          </div>

          <Button
            variant="primary" size="md" icon={<Send size={13}/>}
            loading={emailSending} onClick={sendApplication}
          >
            Send Application
          </Button>
        </div>
      </Modal>

      {/* History item preview drawer */}
      <Drawer
        open={!!previewItem}
        onClose={() => setPreviewItem(null)}
        title={previewItem ? `${CONTENT_LABELS[previewItem.proposal_type] || previewItem.proposal_type} · ${previewItem.job_title}` : ''}
      >
        {previewItem && (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
              <Badge color={CONTENT_BADGE_COLORS[previewItem.proposal_type] || 'purple'}>
                {CONTENT_LABELS[previewItem.proposal_type] || previewItem.proposal_type}
              </Badge>
              <Badge color={(STATUS_META[previewItem.status] || STATUS_META.draft).color} dot>
                {(STATUS_META[previewItem.status] || STATUS_META.draft).emoji} {(STATUS_META[previewItem.status] || STATUS_META.draft).label}
              </Badge>
            </div>

            <div>
              <p style={{ fontSize:12, color:'var(--text-secondary)', marginBottom:2 }}>Company</p>
              <p style={{ fontSize:14, fontWeight:600, color:'var(--text-primary)' }}>{previewItem.company_name}</p>
            </div>
            <div>
              <p style={{ fontSize:12, color:'var(--text-secondary)', marginBottom:2 }}>Created</p>
              <p style={{ fontSize:13, color:'var(--text-primary)' }}>{new Date(previewItem.created_at).toLocaleString()}</p>
            </div>

            {previewItem.proposal_type === 'tailored_resume' && tryParseJSON(previewItem.proposal_text)?.injected_keywords?.length > 0 && (
              <div>
                <p style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', marginBottom:6 }}>Injected keywords</p>
                <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                  {tryParseJSON(previewItem.proposal_text).injected_keywords.map(k => <Badge key={k} color="success" size="sm">{k}</Badge>)}
                </div>
              </div>
            )}

            <div>
              <p style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', marginBottom:6 }}>Content</p>
              <div style={{
                background:'var(--bg-elevated)', border:'1px solid var(--border)',
                borderRadius:10, padding:14, whiteSpace:'pre-wrap',
                fontSize:13, lineHeight:1.7, color:'var(--text-primary)',
              }}>
                {historyItemPlainText(previewItem)}
              </div>
            </div>

            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <Button variant="secondary" size="sm" icon={<Copy size={12}/>}
                onClick={() => { navigator.clipboard.writeText(historyItemPlainText(previewItem)); toast?.success('Copied!'); }}>
                Copy
              </Button>
              {['cover_letter', 'proposal', 'tailored_resume'].includes(previewItem.proposal_type) && (
                <Button variant="secondary" size="sm" icon={<Download size={12}/>} onClick={() => downloadHistoryPdf(previewItem)}>
                  Download PDF
                </Button>
              )}
              {previewItem.status !== 'archived' && (
                <Button variant="primary" size="sm" icon={<Send size={12}/>}
                  onClick={() => { resendFromHistory(previewItem); setPreviewItem(null); }}>
                  Resend Email
                </Button>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Delete confirmation modal */}
      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete History Item"
        maxWidth={420}
      >
        <p style={{ fontSize:13, color:'var(--text-secondary)', lineHeight:1.6, marginBottom:20 }}>
          Are you sure you want to delete this{' '}
          <strong style={{ color:'var(--text-primary)' }}>
            {deleteTarget ? (CONTENT_LABELS[deleteTarget.proposal_type] || deleteTarget.proposal_type) : ''}
          </strong>
          {deleteTarget ? ` for ${deleteTarget.job_title}` : ''}? This cannot be undone.
        </p>
        <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
          <Button variant="secondary" size="sm" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger" size="sm" icon={<Trash2 size={12} />}
            loading={deletingId === deleteTarget?.proposal_id}
            onClick={confirmDeleteHistoryItem}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </AppLayout>
  );
}

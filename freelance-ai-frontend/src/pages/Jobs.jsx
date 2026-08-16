import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { jobsAPI, matchAPI, resumeAPI, applyAPI, whatsappAPI, emailAPI } from '../services/api';
import {
  scoreColor, parseMissingSkills,
  matchTier, buildMatchReason, getEmploymentTags,
  getResumeDisplayName,
} from '../utils/helpers';
import AppLayout     from '../components/layout/AppLayout';
import { useAppToast } from '../components/layout/AppLayout';
import Card          from '../components/ui/Card';
import Button        from '../components/ui/Button';
import Badge         from '../components/ui/Badge';
import Input         from '../components/ui/Input';
import Spinner       from '../components/ui/Spinner';
import ProgressBar   from '../components/ui/ProgressBar';
import EmptyState    from '../components/ui/EmptyState';
import Modal         from '../components/ui/Modal';
import {
  Search, Briefcase, MapPin, Building2,
  ExternalLink, Zap, Filter, RefreshCw,
  ChevronLeft, ChevronRight, X, Sparkles,
  FileText, AlertTriangle, MessageCircle,
  Mail, Phone, ChevronDown, ChevronUp,
  Save, Send, QrCode, LogOut,
} from 'lucide-react';

/* ── Fetch form defaults ── */
const DEFAULT_FETCH = {
  query:            'developer jobs',
  country:          'Pakistan',
  date_posted:      'week',
  employment_types: 'FULLTIME',
};

const WA_STATUS_STYLES = {
  CONNECTED:    { color: 'success', label: 'WhatsApp Connected' },
  INITIALIZING: { color: 'warning', label: 'Initializing…' },
  DISCONNECTED: { color: 'gray',    label: 'WhatsApp Disconnected' },
};

export default function Jobs() {
  const toast = useAppToast();

  // Data
  const [jobs,       setJobs]       = useState([]);
  const [resumes,    setResumes]    = useState([]);
  const [matches,    setMatches]    = useState({});
  const [selected,   setSelected]   = useState(null); // { key, origin, title, company, location, match_score, created, raw }

  // UI state
  const [loading,    setLoading]    = useState(true);
  const [fetching,   setFetching]   = useState(false);
  const [matchingId, setMatchingId] = useState(null);
  const [batchMatching, setBatchMatching] = useState(false);
  const [showFetch,  setShowFetch]  = useState(false);
  const [scanning,   setScanning]   = useState(false);

  // Pagination & search (RapidAPI jobs only — WhatsApp jobs load in full, unpaginated)
  const [search,      setSearch]      = useState('');
  const [page,        setPage]        = useState(1);
  const [total,       setTotal]       = useState(0);
  const [totalPages,  setTotalPages]  = useState(1);

  // Forms
  const [fetchForm,   setFetchForm]  = useState(DEFAULT_FETCH);
  const [scanResult,  setScanResult] = useState(null);

  // Display filters & sorting — client-side only, applied to jobs already loaded into
  // state. Distinct from the Fetch Jobs modal's API ingestion params (query, country,
  // date_posted, employment_types) above, which control what gets fetched from JSearch.
  const [sortBy,           setSortBy]           = useState('highest_match'); // highest_match | newest
  const [matchTierFilter,  setMatchTierFilter]  = useState('all');           // all | strong | moderate
  const [empType,          setEmpType]          = useState('all');           // all | fulltime | remote | contract
  const [contactFilter,    setContactFilter]    = useState('all');           // all | email
  const [recommendedOnly,  setRecommendedOnly]  = useState(false);

  // WhatsApp jobs + connection widget
  const [whatsappJobs,     setWhatsappJobs]     = useState([]);
  const [waStatus,         setWaStatus]         = useState('DISCONNECTED');
  const [waStatusLoading,  setWaStatusLoading]  = useState(true);
  const [waQr,             setWaQr]             = useState(null);
  const [waQrLoading,      setWaQrLoading]      = useState(false);
  const [waPanelOpen,      setWaPanelOpen]      = useState(false);
  const [waDisconnecting,  setWaDisconnecting]  = useState(false);

  // WhatsApp outreach modal
  const [modalOpen,  setModalOpen]  = useState(false);
  const [draftForm,  setDraftForm]  = useState({
    type: 'COLD_OUTREACH', recipient_email: '', job_title: '', company_name: '', context_notes: '',
  });
  const [generating, setGenerating] = useState(false);
  const [draft,      setDraft]      = useState(null); // { subject, body }
  const [saving,     setSaving]     = useState(false);
  const [sending,    setSending]    = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  /* ── Load RapidAPI jobs ── */
  const loadJobs = async (p = 1, s = search) => {
    setLoading(true);
    try {
      const { data } = await jobsAPI.getAll({ search: s, page: p, limit: 10 });
      setJobs(data.jobs        || []);
      setTotal(data.total      || 0);
      setTotalPages(data.total_pages || 1);
    } catch { setJobs([]); }
    finally  { setLoading(false); }
  };

  /* ── WhatsApp connection status ── */
  const fetchWaStatus = useCallback(async () => {
    try {
      const { data } = await whatsappAPI.getStatus();
      if (isMountedRef.current) setWaStatus(data.status || 'DISCONNECTED');
    } catch {
      if (isMountedRef.current) setWaStatus('DISCONNECTED');
    } finally {
      if (isMountedRef.current) setWaStatusLoading(false);
    }
  }, []);

  const fetchWaQr = useCallback(async () => {
    setWaQrLoading(true);
    try {
      const { data } = await whatsappAPI.getQrCode();
      if (isMountedRef.current) {
        setWaStatus(data.status || 'DISCONNECTED');
        setWaQr(data.qr || null);
      }
    } catch {
      // Status polling below will surface a persistent disconnect.
    } finally {
      if (isMountedRef.current) setWaQrLoading(false);
    }
  }, []);

  /* ── Manual disconnect: tears down the server-side client/session, then immediately
     kicks off a fresh QR fetch so a re-scan is one click away instead of requiring a
     separate manual "Refresh". ── */
  const handleDisconnect = async () => {
    setWaDisconnecting(true);
    try {
      await whatsappAPI.disconnect();
      toast?.success('WhatsApp disconnected.');
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Failed to disconnect WhatsApp.');
    } finally {
      if (isMountedRef.current) setWaDisconnecting(false);
    }
    if (isMountedRef.current) {
      setWaStatus('DISCONNECTED');
      setWaQr(null);
      setWaPanelOpen(true);
    }
    fetchWaQr();
  };

  /* ── Load WhatsApp jobs, auto-scoring any that arrived without a match_score ── */
  const loadWhatsappJobs = useCallback(async () => {
    try {
      const { data } = await whatsappAPI.getJobs();
      const list = data.jobs || [];
      if (isMountedRef.current) setWhatsappJobs(list);

      const unscored = list.filter(wj => wj.match_score == null);
      if (unscored.length > 0) {
        const results = await Promise.all(unscored.map(wj =>
          whatsappAPI.matchJob(wj.id)
            .then(r => ({ id: wj.id, match_score: r.data.match_score }))
            .catch(() => null)
        ));
        const scoreMap = {};
        results.forEach(r => { if (r && r.match_score != null) scoreMap[r.id] = r.match_score; });
        if (Object.keys(scoreMap).length > 0 && isMountedRef.current) {
          setWhatsappJobs(prev => prev.map(wj => (
            scoreMap[wj.id] != null ? { ...wj, match_score: scoreMap[wj.id] } : wj
          )));
        }
      }
    } catch {
      if (isMountedRef.current) setWhatsappJobs([]);
    }
  }, []);

  // Guards against two overlapping batch-match passes (e.g. fetchJobs() and the
  // resume-switch effect firing close together) — a ref rather than state so it's
  // always current inside runBatchMatch without needing to be a dependency.
  const batchMatchInFlightRef = useRef(false);

  /* ── Batch-score every fetched RapidAPI job against the active resume.
     ONLY ever called from exactly two triggers, by design:
       1. Immediately after a "Fetch Jobs" run completes (fetchJobs() below).
       2. Immediately after the active resume changes (the effect below).
     Never triggered by mounting/remounting/tab-refocus, and never by simply
     finding unscored jobs on load — a plain page load/refresh only ever reads
     whatever's already persisted via matchAPI.getResults(); it doesn't spend an
     AI/matching pass just because something in the list hasn't been scored yet.
     Per-card "Match" buttons remain the fallback for scoring an individual
     leftover job on demand. ── */
  const runBatchMatch = useCallback(async () => {
    if (batchMatchInFlightRef.current) return;
    batchMatchInFlightRef.current = true;
    setBatchMatching(true);
    try {
      await matchAPI.matchAll();
      const { data } = await matchAPI.getResults();
      const map = {};
      (data?.results || []).forEach(x => { map[x.job_id] = x; });
      if (isMountedRef.current) setMatches(map);
    } catch {
      // Leave whatever matches are already loaded; per-card "Match" buttons remain as a fallback.
    } finally {
      batchMatchInFlightRef.current = false;
      if (isMountedRef.current) setBatchMatching(false);
    }
  }, []);

  /* ── Initial load — jobs, resumes, and WhatsApp status. Scores are NOT fetched
     here: that's handled by the resume-scoped effect below, which needs to know
     the active resume first (so it can ask the backend for exactly that resume's
     scores) and runs regardless of whether this is a fresh mount or not. ── */
  useEffect(() => {
    loadJobs();
    resumeAPI.getAll().then(r => setResumes(r.data || [])).catch(() => {});
    fetchWaStatus();
    loadWhatsappJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeResumeId = resumes.find(r => r.is_active)?.resume_id ?? null;

  /* ── Scores tracked per active resume — this is the single source of truth for
     what gets shown, and it's keyed on activeResumeId itself rather than an
     in-memory "was it different last time" ref. A ref-based comparison silently
     breaks the moment this component remounts (which is exactly what happens on
     every route navigation): the ref resets to "unknown" on mount, so switching
     resumes on the Resumes page and then navigating back here was never detected
     as a change at all — the very bug this effect exists to fix.
       - Always fetches this resume's persisted scores fresh (matchAPI.getResults()
         is scoped server-side to resume_id), covering trigger #1 (a plain page
         load/refresh reads what's on record, no AI call).
       - If that resume has literally never been scored (zero rows — e.g. it was
         *just* set active and has no history), automatically runs a batch match
         for it once jobs are available. That's trigger #2: an explicit resume
         switch, detected the moment its scores turn out not to exist yet, which
         works identically whether the switch happened in this same mount or on a
         completely separate visit to the Resumes page.
       - If it already has scores on record, they're rendered as-is — no redundant
         AI recompute just because the page was revisited.
     Trigger #3 (the "Fetch Jobs" button) calls runBatchMatch() directly, in
     fetchJobs() below. ──
     `jobsReady` (below) is a one-way flip from false to true, unlike `loading`
     (which also toggles on every later pagination click) — using it instead of
     `loading` here means paginating through an already-scored resume's job list
     doesn't re-run this fetch/auto-score check on every page change. ── */
  const jobsReady = jobs.length > 0;

  useEffect(() => {
    if (activeResumeId == null) { setMatches({}); return; } // no active resume — nothing to show
    if (!jobsReady) return;                                 // wait for jobs to be loaded

    let cancelled = false;
    setMatches({}); // whatever was showing belongs to a different resume (or nothing yet)

    matchAPI.getResults().then(({ data }) => {
      if (cancelled || !isMountedRef.current) return;
      const results = data?.results || [];
      const map = {};
      results.forEach(x => { map[x.job_id] = x; });
      setMatches(map);

      if (results.length === 0) runBatchMatch();
    }).catch(() => {});

    return () => { cancelled = true; };
  }, [activeResumeId, jobsReady, runBatchMatch]);

  /* ── Poll WhatsApp status while not connected; refresh QR while pending ── */
  useEffect(() => {
    if (waStatus === 'CONNECTED') { setWaQr(null); return; }

    fetchWaQr();
    const statusPoll = setInterval(fetchWaStatus, 5000);
    const qrPoll      = setInterval(fetchWaQr, 20000);
    return () => { clearInterval(statusPoll); clearInterval(qrPoll); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waStatus === 'CONNECTED']);

  /* ── Poll the live WhatsApp job feed while connected ── */
  useEffect(() => {
    if (waStatus !== 'CONNECTED') return;
    const jobsPoll = setInterval(loadWhatsappJobs, 20000);
    return () => clearInterval(jobsPoll);
  }, [waStatus, loadWhatsappJobs]);

  /* ── Search ── */
  const handleSearch = (e) => {
    e.preventDefault();
    setPage(1);
    loadJobs(1, search);
  };

  /* ── Fetch from LinkedIn ── */
  const fetchJobs = async () => {
    setFetching(true);
    try {
      const { data } = await jobsAPI.fetch(fetchForm);
      toast?.success(`✅ Fetched ${data.inserted} new jobs (${data.skipped} duplicates skipped)`);
      setShowFetch(false);
      await loadJobs();
      runBatchMatch();
    } catch (e) {
      toast?.error(e.response?.data?.message || '❌ Fetch failed. Check your RapidAPI key.');
    } finally { setFetching(false); }
  };

  /* ── Active resume ── */
  const activeResume = resumes.find(r => r.is_active);

  /* ── Match single job ── */
  const matchSingle = async (job_id) => {
    if (!activeResume) {
      toast?.error('No active resume selected. Please select or upload a resume to continue matching.');
      return;
    }
    setMatchingId(job_id);
    try {
      const { data } = await matchAPI.matchJob({ job_id });
      setMatches(m => ({
        ...m,
        [job_id]: {
          match_score:    data.match_score,
          missing_skills: data.missing_skills,
          matched_skills: data.matched_skills,
        },
      }));
      toast?.success(`Match score: ${data.match_score}%`);
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Matching failed.');
    } finally { setMatchingId(null); }
  };

  /* ── Scan for apply ── */
  const scanJob = async (job) => {
    if (!job.job_url) { toast?.error('This job has no apply URL.'); return; }
    setScanning(true);
    setScanResult(null);
    try {
      const { data } = await applyAPI.scan({ job_id: job.job_id });
      setScanResult(data);
      if (data.scan?.success) {
        toast?.success(`Found ${data.scan.field_count} fillable fields`);
      } else {
        toast?.warning(data.scan?.message || 'Could not scan this page.');
      }
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Scan failed.');
    } finally { setScanning(false); }
  };

  /* ── WhatsApp outreach modal ── */
  const channelNameOf = (wj) => wj.source_channel_name || (wj.source_channel ? wj.source_channel.split('@')[0] : 'WhatsApp');

  const openDraftModal = (wj) => {
    setDraft(null);
    setDraftForm({
      type:            'COLD_OUTREACH',
      recipient_email: wj.recruiter_email || '',
      job_title:       wj.title || '',
      company_name:    wj.company_name || '',
      context_notes:   wj.summary || '',
    });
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

  /* ── Pagination (RapidAPI jobs) ── */
  const goPage = (p) => { setPage(p); loadJobs(p); };

  /* ── Unified card list: RapidAPI + WhatsApp, normalized to a common shape ── */
  const cards = useMemo(() => {
    const rapidapiCards = jobs.map(job => ({
      key:         `rapidapi-${job.job_id}`,
      origin:      'rapidapi',
      title:       job.title,
      company:     job.company,
      location:    job.location,
      match_score: matches[job.job_id]?.match_score ?? null,
      created:     job.fetched_at,
      raw:         job,
    }));

    const whatsappCards = whatsappJobs.map(wj => ({
      key:         `whatsapp-${wj.id}`,
      origin:      'whatsapp',
      title:       wj.title || 'Untitled opportunity',
      company:     wj.company_name,
      location:    wj.location,
      match_score: wj.match_score,
      created:     wj.created_at,
      raw:         wj,
    }));

    return [...rapidapiCards, ...whatsappCards];
  }, [jobs, matches, whatsappJobs]);

  /* ── Filtering & sorting (client-side, over the currently loaded RapidAPI page + all WhatsApp jobs) ── */
  const displayedCards = useMemo(() => {
    const q = search.trim().toLowerCase();

    let rows = cards.filter(card => {
      const score = card.match_score;

      if (recommendedOnly && !(score >= 75)) return false;

      if (matchTierFilter === 'strong' && !(score >= 70)) return false;
      if (matchTierFilter === 'moderate' && !(score >= 40 && score < 70)) return false;

      // RapidAPI jobs are already filtered server-side by the same search query
      // (loadJobs passes `search` to the API). WhatsApp jobs load unpaginated and
      // unfiltered, so the same query is applied here client-side, over the same
      // title/company/summary/skills fields, to keep both sources consistent.
      if (q && card.origin === 'whatsapp') {
        const wj = card.raw;
        const haystack = [card.title, card.company, wj.summary, ...(wj.skills || [])]
          .filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      // Only WhatsApp cards carry a recruiter_email — RapidAPI listings have no
      // equivalent field, so they're excluded outright when this filter is active.
      if (contactFilter === 'email' && !(card.origin === 'whatsapp' && card.raw.recruiter_email)) return false;

      // Employment type is a RapidAPI-only dimension — WhatsApp cards don't carry that
      // data, so they pass through unaffected rather than being hidden by a filter that
      // doesn't apply to them.
      if (empType !== 'all' && card.origin === 'rapidapi') {
        const tags = getEmploymentTags(card.raw);
        if (empType === 'fulltime' && !tags.includes('Full Time')) return false;
        if (empType === 'remote' && !tags.includes('Remote')) return false;
        if (empType === 'contract' && !(tags.includes('Contract') || tags.includes('Freelance'))) return false;
      }

      return true;
    });

    const scoreOf = (card) => card.match_score ?? -Infinity;
    const dateOf  = (card) => card.created ? new Date(card.created).getTime() : 0;

    if (sortBy === 'newest') {
      rows.sort((a, b) => dateOf(b) - dateOf(a));
    } else { // highest_match
      rows.sort((a, b) => scoreOf(b) - scoreOf(a));
    }

    return rows;
  }, [cards, search, matchTierFilter, sortBy, empType, contactFilter, recommendedOnly]);

  const filterSelectStyle = {
    background:   'var(--bg-elevated)',
    border:       '1px solid var(--border-light)',
    borderRadius: 10,
    padding:      '8px 10px',
    color:        'var(--text-primary)',
    fontSize:     12,
    outline:      'none',
  };

  const waStatusStyle = WA_STATUS_STYLES[waStatus] || WA_STATUS_STYLES.DISCONNECTED;

  return (
    <AppLayout>
      <div style={{ display:'flex', flexDirection:'column', gap:20 }}>

        {/* ── Header ── */}
        <div className="anim-fadeInUp" style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-end' }}>
          <div>
            <h1 style={{ fontSize:22, fontWeight:700, color:'var(--text-primary)', marginBottom:4 }}>
              Job Matching
            </h1>
            <div style={{ fontSize:13, color:'var(--text-secondary)', display:'flex', alignItems:'center', gap:8 }}>
              <span>{total} RapidAPI jobs · {whatsappJobs.length} WhatsApp jobs · matched against your resume skills</span>
              {batchMatching && (
                <span style={{ display:'inline-flex', alignItems:'center', gap:5, color:'var(--text-muted)' }}>
                  <Spinner size={11} thickness={2} /> Scoring matches…
                </span>
              )}
            </div>
          </div>
          <div style={{ display:'flex', gap:10 }}>
            <Button
              variant="secondary"
              size="sm"
              icon={<Filter size={13} />}
              onClick={() => setShowFetch(s => !s)}
            >
              {showFetch ? 'Close' : 'Fetch Jobs'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<RefreshCw size={13} />}
              onClick={() => { loadJobs(); loadWhatsappJobs(); }}
            >
              Refresh
            </Button>
          </div>
        </div>

        {/* ── WhatsApp connection widget (compact, collapsible) ── */}
        <Card className="anim-fadeInUp delay-1" padding={14}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
            <div style={{ display:'flex', alignItems:'center', gap:10 }}>
              <MessageCircle size={14} color="var(--text-muted)" />
              {waStatusLoading ? (
                <span style={{ fontSize:12, color:'var(--text-secondary)' }}>Checking WhatsApp connection...</span>
              ) : (
                <Badge color={waStatusStyle.color} dot>{waStatusStyle.label}</Badge>
              )}
            </div>
            <div style={{ display:'flex', gap:8 }}>
              {waStatus === 'CONNECTED' && (
                <Button
                  variant="danger"
                  size="sm"
                  icon={<LogOut size={12} />}
                  loading={waDisconnecting}
                  onClick={handleDisconnect}
                >
                  Disconnect WhatsApp
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                icon={waPanelOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                onClick={() => setWaPanelOpen(o => !o)}
              >
                {waPanelOpen ? 'Hide' : (waStatus === 'CONNECTED' ? 'Details' : 'Connect')}
              </Button>
            </div>
          </div>

          {waPanelOpen && waStatus !== 'CONNECTED' && (
            <div style={{ marginTop:14, display:'flex', flexWrap:'wrap', gap:16, alignItems:'flex-start' }}>
              <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.6, flex:1, minWidth:200 }}>
                Scan the QR code with WhatsApp (Linked Devices) to start pulling job posts from your channels
                directly into this feed.
              </p>
              <div style={{
                width:160, minHeight:160, flexShrink:0, display:'flex', flexDirection:'column',
                alignItems:'center', justifyContent:'center', gap:8,
                background:'var(--bg-elevated)', border:'1px solid var(--border-light)',
                borderRadius:12, padding:12,
              }}>
                {waQrLoading && !waQr ? (
                  <Spinner size={24} thickness={3} />
                ) : waQr ? (
                  <img src={waQr} alt="WhatsApp QR code" style={{ width:130, height:130, borderRadius:6, background:'#fff', padding:5 }} />
                ) : (
                  <QrCode size={24} color="var(--text-muted)" />
                )}
                <Button variant="ghost" size="sm" icon={<RefreshCw size={10} />} onClick={fetchWaQr} loading={waQrLoading}>
                  Refresh
                </Button>
              </div>
            </div>
          )}

          {waPanelOpen && waStatus === 'CONNECTED' && (
            <p style={{ marginTop:12, fontSize:12, color:'var(--text-secondary)' }}>
              Listening for job posts in your monitored WhatsApp channels — {whatsappJobs.length} captured so far.
            </p>
          )}
        </Card>

        {/* ── Active resume notice ── */}
        {activeResume ? (
          <div className="anim-fadeInUp" style={{
            display:'flex', alignItems:'center', gap:8,
            background:'rgba(16,185,129,0.08)', border:'1px solid rgba(16,185,129,0.2)',
            borderRadius:10, padding:'10px 14px',
          }}>
            <FileText size={13} color="#10B981" />
            <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
              Using Active Resume: <strong style={{ color:'var(--text-primary)' }}>{getResumeDisplayName(activeResume)}</strong>
            </p>
          </div>
        ) : (
          <div className="anim-fadeInUp" style={{
            display:'flex', alignItems:'center', gap:8,
            background:'rgba(245,158,11,0.08)', border:'1px solid rgba(245,158,11,0.2)',
            borderRadius:10, padding:'10px 14px',
          }}>
            <AlertTriangle size={13} color="#F59E0B" />
            <p style={{ fontSize:12, color:'var(--badge-warning-text)' }}>
              No active resume selected. Please select or upload a resume to continue matching.
            </p>
          </div>
        )}

        {/* ── Fetch panel ── */}
        {showFetch && (
          <Card className="anim-fadeInUp">
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
              <p style={{ fontWeight:600, fontSize:14, color:'var(--text-primary)' }}>
                Fetch Jobs via JSearch API
              </p>
              <button
                onClick={() => setShowFetch(false)}
                style={{ background:'none', border:'none', color:'var(--text-muted)', cursor:'pointer' }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr 1fr auto', gap:12, alignItems:'flex-end' }}>
              <Input
                label="Search Query"
                placeholder="e.g. .net, backend, ai engineer, full stack"
                value={fetchForm.query}
                onChange={e => setFetchForm(f => ({ ...f, query: e.target.value }))}
              />
              <Input
                label="Country"
                placeholder="e.g. Pakistan, USA, Remote"
                value={fetchForm.country}
                onChange={e => setFetchForm(f => ({ ...f, country: e.target.value }))}
              />
              <div>
                <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
                  Date Posted
                </label>
                <select
                  value={fetchForm.date_posted}
                  onChange={e => setFetchForm(f => ({ ...f, date_posted: e.target.value }))}
                  style={{
                    width:'100%', background:'var(--bg-elevated)',
                    border:'1px solid var(--border-light)', borderRadius:10,
                    padding:'10px 12px', color:'var(--text-primary)', fontSize:13, outline:'none',
                  }}
                >
                  {['today','3days','week','month','all'].map(v => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize:12, fontWeight:500, color:'var(--text-secondary)', display:'block', marginBottom:6 }}>
                  Job Type
                </label>
                <select
                  value={fetchForm.employment_types}
                  onChange={e => setFetchForm(f => ({ ...f, employment_types: e.target.value }))}
                  style={{
                    width:'100%', background:'var(--bg-elevated)',
                    border:'1px solid var(--border-light)', borderRadius:10,
                    padding:'10px 12px', color:'var(--text-primary)', fontSize:13, outline:'none',
                  }}
                >
                  {['FULLTIME','PARTTIME','CONTRACTOR','INTERN'].map(v => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <Button
                variant="primary"
                icon={<Zap size={13} />}
                loading={fetching}
                onClick={fetchJobs}
              >
                Fetch
              </Button>
            </div>
          </Card>
        )}

        {/* ── Main content ── */}
        <div
          className="anim-fadeInUp delay-1"
          style={{ display:'grid', gridTemplateColumns:'1fr 380px', gap:20 }}
        >

          {/* ── Job list ── */}
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>

            {/* Search bar */}
            <form onSubmit={handleSearch} style={{ display:'flex', gap:10 }}>
              <div style={{ flex:1 }}>
                <Input
                  placeholder="Search by title, company or skill..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  icon={<Search size={14} />}
                />
              </div>
              <Button variant="primary" type="submit" icon={<Search size={13} />}>
                Search
              </Button>
            </form>

            {/* Filter toolbar */}
            <Card padding={14}>
              <div style={{ display:'flex', flexWrap:'wrap', gap:10, alignItems:'center' }}>
                <select value={sortBy} onChange={e => setSortBy(e.target.value)} style={filterSelectStyle}>
                  <option value="highest_match">Sort: Highest Match</option>
                  <option value="newest">Sort: Most Recent</option>
                </select>

                <select value={matchTierFilter} onChange={e => setMatchTierFilter(e.target.value)} style={filterSelectStyle}>
                  <option value="all">Match Tier: All Matches</option>
                  <option value="strong">Strong Match (≥70%)</option>
                  <option value="moderate">Moderate Match (40-69%)</option>
                </select>

                <select value={empType} onChange={e => setEmpType(e.target.value)} style={filterSelectStyle}>
                  <option value="all">Employment Type: All Types</option>
                  <option value="fulltime">Full-Time</option>
                  <option value="remote">Remote</option>
                  <option value="contract">Contract/Freelance</option>
                </select>

                <select value={contactFilter} onChange={e => setContactFilter(e.target.value)} style={filterSelectStyle}>
                  <option value="all">Contact: All Jobs</option>
                  <option value="email">Contact: Direct Email Available</option>
                </select>

                <Button
                  variant={recommendedOnly ? 'primary' : 'ghost'}
                  size="sm"
                  icon={<Sparkles size={12} />}
                  onClick={() => setRecommendedOnly(v => !v)}
                >
                  ✨ AI Recommended Only
                </Button>
              </div>
            </Card>

            {/* Jobs */}
            {loading ? (
              <div style={{ display:'flex', justifyContent:'center', padding:48 }}>
                <Spinner size={32} thickness={3} />
              </div>
            ) : cards.length === 0 ? (
              <Card>
                <EmptyState
                  icon="💼"
                  title="No jobs found"
                  desc="Fetch jobs from LinkedIn via the JSearch API, or connect WhatsApp above, to get started."
                  action={
                    <Button variant="primary" size="sm" onClick={() => setShowFetch(true)}>
                      Fetch Jobs
                    </Button>
                  }
                />
              </Card>
            ) : displayedCards.length === 0 ? (
              <Card>
                <EmptyState
                  icon="🔍"
                  title="No jobs match your filters"
                  desc="Try loosening the Match Tier, Employment Type, or Contact filters."
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setMatchTierFilter('all'); setSortBy('highest_match'); setEmpType('all');
                        setContactFilter('all'); setRecommendedOnly(false);
                      }}
                    >
                      Clear Filters
                    </Button>
                  }
                />
              </Card>
            ) : (
              <>
                {displayedCards.map((card, i) => {
                  const isSelected = selected?.key === card.key;
                  const tier       = matchTier(card.match_score);
                  const animClass  = `anim-fadeInUp delay-${Math.min(i + 1, 5)}`;
                  const containerStyle = {
                    background:   isSelected ? 'rgba(99,102,241,0.06)' : 'var(--bg-card)',
                    border:       `1px solid ${isSelected ? 'rgba(99,102,241,0.35)' : 'var(--border)'}`,
                    borderRadius: 14,
                    padding:      '16px 18px',
                    cursor:       'pointer',
                    transition:   'all 0.15s ease',
                  };
                  const onMouseEnter = e => {
                    if (!isSelected) {
                      e.currentTarget.style.borderColor = 'var(--border-light)';
                      e.currentTarget.style.transform   = 'translateY(-1px)';
                    }
                  };
                  const onMouseLeave = e => {
                    if (!isSelected) {
                      e.currentTarget.style.borderColor = 'var(--border)';
                      e.currentTarget.style.transform   = 'translateY(0)';
                    }
                  };

                  /* ── RapidAPI card ── */
                  if (card.origin === 'rapidapi') {
                    const job    = card.raw;
                    const m      = matches[job.job_id];
                    const reason = m
                      ? buildMatchReason(parseMissingSkills(m.matched_skills), parseMissingSkills(m.missing_skills), m.match_score)
                      : null;

                    return (
                      <div
                        key={card.key}
                        className={animClass}
                        data-job-source={job.source || 'rapidapi'}
                        onClick={() => setSelected(isSelected ? null : card)}
                        style={containerStyle}
                        onMouseEnter={onMouseEnter}
                        onMouseLeave={onMouseLeave}
                      >
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12 }}>
                          <div style={{ flex:1, minWidth:0 }}>
                            <div style={{ display:'flex', flexWrap:'wrap', gap:6, alignItems:'center', marginBottom:5 }}>
                              <p style={{ fontSize:14, fontWeight:600, color:'var(--text-primary)' }}>
                                {job.title}
                              </p>
                              {tier && (
                                <Badge color={tier.color}>
                                  {tier.stars} {tier.label} · {m.match_score}%
                                </Badge>
                              )}
                            </div>

                            {reason && (
                              <p style={{ fontSize:11, color:'var(--text-muted)', fontStyle:'italic', marginBottom:5 }}>
                                {reason}
                              </p>
                            )}

                            <div style={{ display:'flex', flexWrap:'wrap', gap:12 }}>
                              <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color:'var(--text-secondary)' }}>
                                <Building2 size={11} /> {job.company}
                              </span>
                              <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color:'var(--text-secondary)' }}>
                                <MapPin size={11} /> {job.location}
                              </span>
                              {job.source && (
                                <span style={{ fontSize:11, color:'var(--text-muted)' }}>
                                  {job.source}
                                </span>
                              )}
                            </div>
                          </div>

                          <div style={{ display:'flex', gap:6, flexShrink:0 }} onClick={e => e.stopPropagation()}>
                            {!m && (
                              <Button
                                variant="secondary"
                                size="sm"
                                icon={<Zap size={11} />}
                                loading={matchingId === job.job_id}
                                onClick={() => matchSingle(job.job_id)}
                              >
                                Match
                              </Button>
                            )}
                            {job.job_url && (
                              <a href={job.job_url} target="_blank" rel="noreferrer">
                                <Button variant="ghost" size="sm" icon={<ExternalLink size={11} />}>
                                  Apply
                                </Button>
                              </a>
                            )}
                          </div>
                        </div>

                        {job.description_preview && (
                          <p style={{
                            fontSize:   12,
                            color:      'var(--text-secondary)',
                            marginTop:  10,
                            lineHeight: 1.6,
                            display:    '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient:'vertical',
                            overflow:   'hidden',
                          }}>
                            {job.description_preview}
                          </p>
                        )}

                        {m && (
                          <div style={{ marginTop:10 }}>
                            <ProgressBar value={m.match_score} color="auto" showValue={false} height={4} />
                          </div>
                        )}
                      </div>
                    );
                  }

                  /* ── WhatsApp card ── */
                  const wj = card.raw;

                  return (
                    <div
                      key={card.key}
                      className={animClass}
                      data-job-source="whatsapp"
                      onClick={() => setSelected(isSelected ? null : card)}
                      style={containerStyle}
                      onMouseEnter={onMouseEnter}
                      onMouseLeave={onMouseLeave}
                    >
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12 }}>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ display:'flex', flexWrap:'wrap', gap:6, alignItems:'center', marginBottom:5 }}>
                            <p style={{ fontSize:14, fontWeight:600, color:'var(--text-primary)' }}>
                              {card.title}
                            </p>
                            {tier && (
                              <Badge color={tier.color}>
                                {tier.stars} {tier.label} · {card.match_score}%
                              </Badge>
                            )}
                          </div>

                          <div style={{ display:'flex', flexWrap:'wrap', gap:12 }}>
                            {card.company && (
                              <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color:'var(--text-secondary)' }}>
                                <Building2 size={11} /> {card.company}
                              </span>
                            )}
                            {card.location && (
                              <span style={{ display:'flex', alignItems:'center', gap:5, fontSize:12, color:'var(--text-secondary)' }}>
                                <MapPin size={11} /> {card.location}
                              </span>
                            )}
                          </div>

                          {wj.summary && (
                            <p style={{
                              fontSize: 12, color:'var(--text-secondary)', marginTop:8, fontStyle:'italic',
                              display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical', overflow:'hidden',
                            }}>
                              {wj.summary}
                            </p>
                          )}
                        </div>

                        <div style={{ display:'flex', gap:6, flexShrink:0 }} onClick={e => e.stopPropagation()}>
                          {wj.recruiter_email && (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Sparkles size={11} />}
                              onClick={() => openDraftModal(wj)}
                            >
                              Email
                            </Button>
                          )}
                        </div>
                      </div>

                      {card.match_score != null && (
                        <div style={{ marginTop:10 }}>
                          <ProgressBar value={card.match_score} color="auto" showValue={false} height={4} />
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Pagination (RapidAPI jobs only) */}
                {totalPages > 1 && (
                  <div style={{ display:'flex', gap:8, justifyContent:'center', alignItems:'center', marginTop:4 }}>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ChevronLeft size={13} />}
                      disabled={page === 1}
                      onClick={() => goPage(page - 1)}
                    >
                      Prev
                    </Button>
                    <span style={{ fontSize:13, color:'var(--text-secondary)', padding:'0 8px' }}>
                      {page} / {totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ChevronRight size={13} />}
                      disabled={page === totalPages}
                      onClick={() => goPage(page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* ── Detail panel ── */}
          <div style={{ position:'sticky', top:88 }}>
            {!selected ? (
              <Card style={{ textAlign:'center', padding:48 }}>
                <Briefcase size={32} color="var(--text-muted)" style={{ margin:'0 auto 12px' }} />
                <p style={{ fontSize:13, color:'var(--text-secondary)' }}>
                  Click any job to see details, match score, and action options
                </p>
              </Card>
            ) : selected.origin === 'rapidapi' ? (
              <Card style={{ display:'flex', flexDirection:'column', gap:0, padding:0, overflow:'hidden' }}>

                {/* Header */}
                <div style={{ padding:'18px 20px', borderBottom:'1px solid var(--border)' }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:10 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ fontSize:15, fontWeight:700, color:'var(--text-primary)', marginBottom:3 }}>
                        {selected.raw.title}
                      </p>
                      <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
                        {selected.raw.company} · {selected.raw.location}
                      </p>
                    </div>
                    <button
                      onClick={() => setSelected(null)}
                      style={{ background:'none', border:'none', color:'var(--text-muted)', cursor:'pointer', flexShrink:0 }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                    {selected.raw.job_url && (
                      <a href={selected.raw.job_url} target="_blank" rel="noreferrer" style={{ flex:1 }}>
                        <Button variant="primary" size="sm" icon={<ExternalLink size={12} />} fullWidth>
                          Apply Now
                        </Button>
                      </a>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Sparkles size={12} />}
                      loading={scanning}
                      onClick={() => scanJob(selected.raw)}
                    >
                      AI Fill
                    </Button>
                    {!matches[selected.raw.job_id] && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Zap size={12} />}
                        loading={matchingId === selected.raw.job_id}
                        onClick={() => matchSingle(selected.raw.job_id)}
                      >
                        Match
                      </Button>
                    )}
                  </div>
                </div>

                {matches[selected.raw.job_id] && (
                  <div style={{ padding:'14px 20px', borderBottom:'1px solid var(--border)', background:'rgba(99,102,241,0.04)' }}>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                      <p style={{ fontSize:12, color:'var(--text-secondary)' }}>Match Score</p>
                      <p style={{
                        fontSize:   20,
                        fontWeight: 800,
                        color:      scoreColor(matches[selected.raw.job_id].match_score),
                      }}>
                        {matches[selected.raw.job_id].match_score}%
                      </p>
                    </div>
                    <ProgressBar
                      value={matches[selected.raw.job_id].match_score}
                      color="auto"
                      showValue={false}
                      height={6}
                    />

                    {parseMissingSkills(matches[selected.raw.job_id].missing_skills).length > 0 && (
                      <div style={{ marginTop:12 }}>
                        <p style={{ fontSize:11, color:'var(--text-muted)', marginBottom:6 }}>
                          Missing skills:
                        </p>
                        <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                          {parseMissingSkills(matches[selected.raw.job_id].missing_skills)
                            .slice(0, 6)
                            .map(s => <Badge key={s} color="danger" size="sm">{s}</Badge>)
                          }
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {scanResult?.scan?.success && (
                  <div style={{ padding:'14px 20px', borderBottom:'1px solid var(--border)', background:'rgba(16,185,129,0.04)' }}>
                    <p style={{ fontSize:12, fontWeight:600, color:'#10B981', marginBottom:8 }}>
                      ✅ {scanResult.scan.field_count} fields detected
                    </p>
                    <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
                      {scanResult.scan.fields?.slice(0,4).map((f, i) => (
                        <div key={i} style={{ display:'flex', gap:6, alignItems:'center' }}>
                          <div style={{ width:5, height:5, borderRadius:'50%', background:'#10B981', flexShrink:0 }} />
                          <p style={{ fontSize:11, color:'var(--text-secondary)' }}>
                            {f.label || f.name || 'Field'} ({f.type})
                          </p>
                        </div>
                      ))}
                      {scanResult.scan.fields?.length > 4 && (
                        <p style={{ fontSize:11, color:'var(--text-muted)' }}>
                          +{scanResult.scan.fields.length - 4} more fields
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div style={{ padding:'14px 20px', flex:1, overflowY:'auto', maxHeight:280 }}>
                  <p style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>
                    Description
                  </p>
                  <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.8 }}>
                    {selected.raw.description_preview || 'No description available.'}
                  </p>
                </div>
              </Card>
            ) : (
              <Card style={{ display:'flex', flexDirection:'column', gap:0, padding:0, overflow:'hidden' }}>

                {/* Header */}
                <div style={{ padding:'18px 20px', borderBottom:'1px solid var(--border)' }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:10 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ fontSize:15, fontWeight:700, color:'var(--text-primary)', marginBottom:3 }}>
                        {selected.raw.title || 'Untitled opportunity'}
                      </p>
                      <p style={{ fontSize:12, color:'var(--text-secondary)' }}>
                        {selected.raw.company_name || 'Unknown company'} · {selected.raw.location || 'Location not specified'}
                      </p>
                      <p style={{ fontSize:11, color:'var(--text-muted)', marginTop:2 }}>
                        via WhatsApp: {channelNameOf(selected.raw)}
                      </p>
                    </div>
                    <button
                      onClick={() => setSelected(null)}
                      style={{ background:'none', border:'none', color:'var(--text-muted)', cursor:'pointer', flexShrink:0 }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {selected.raw.recruiter_email && (
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Sparkles size={12} />}
                      fullWidth
                      onClick={() => openDraftModal(selected.raw)}
                    >
                      Send AI Cold Email
                    </Button>
                  )}
                </div>

                {/* Match score + skill breakdown */}
                <div style={{ padding:'14px 20px', borderBottom:'1px solid var(--border)', background:'rgba(99,102,241,0.04)' }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                    <p style={{ fontSize:12, color:'var(--text-secondary)' }}>Match Score</p>
                    {selected.raw.match_score != null ? (
                      <p style={{ fontSize:20, fontWeight:800, color: scoreColor(selected.raw.match_score) }}>
                        {selected.raw.match_score}%
                      </p>
                    ) : (
                      <p style={{ fontSize:12, color:'var(--text-muted)' }}>Not scored</p>
                    )}
                  </div>
                  {selected.raw.match_score != null && (
                    <ProgressBar value={selected.raw.match_score} color="auto" showValue={false} height={6} />
                  )}

                  {selected.raw.skills?.length > 0 && (
                    <div style={{ marginTop:12 }}>
                      <p style={{ fontSize:11, color:'var(--text-muted)', marginBottom:6 }}>
                        Required skills:
                      </p>
                      <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                        {selected.raw.skills.map(s => <Badge key={s} color="primary" size="sm">{s}</Badge>)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Recruiter contact */}
                {(selected.raw.recruiter_email || selected.raw.recruiter_phone) && (
                  <div style={{ padding:'14px 20px', borderBottom:'1px solid var(--border)' }}>
                    <p style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>
                      Recruiter Contact
                    </p>
                    <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                      {selected.raw.recruiter_email && (
                        <Badge color="blue" size="sm">
                          <Mail size={10} style={{ marginRight:2 }} /> {selected.raw.recruiter_email}
                        </Badge>
                      )}
                      {selected.raw.recruiter_phone && (
                        <Badge color="blue" size="sm">
                          <Phone size={10} style={{ marginRight:2 }} /> {selected.raw.recruiter_phone}
                        </Badge>
                      )}
                    </div>
                  </div>
                )}

                {/* AI summary + raw post text */}
                <div style={{ padding:'14px 20px', flex:1, overflowY:'auto', maxHeight:280 }}>
                  {selected.raw.summary && (
                    <>
                      <p style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>
                        AI Summary
                      </p>
                      <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.8, marginBottom:16, fontStyle:'italic' }}>
                        {selected.raw.summary}
                      </p>
                    </>
                  )}
                  <p style={{ fontSize:11, fontWeight:600, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>
                    Original WhatsApp Message
                  </p>
                  <p style={{ fontSize:12, color:'var(--text-secondary)', lineHeight:1.8, whiteSpace:'pre-wrap' }}>
                    {selected.raw.raw_text || 'Not available.'}
                  </p>
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* ── WhatsApp AI outreach modal ── */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={draft ? 'Review & Send' : 'Draft AI Cold Email'}
        maxWidth={620}
      >
        {!draft ? (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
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
                placeholder="Any extra context to weave into the email..."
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

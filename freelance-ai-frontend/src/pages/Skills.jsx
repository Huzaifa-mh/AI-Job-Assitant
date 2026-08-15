import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { matchAPI, resumeAPI, athenaAPI, jobsAPI } from '../services/api';
import { parseMissingSkills, scoreColor } from '../utils/helpers';
import { TOKENS as T } from '../utils/designTokens';
import AppLayout, { useAppToast } from '../components/layout/AppLayout';
import Card        from '../components/ui/Card';
import Badge       from '../components/ui/Badge';
import Button      from '../components/ui/Button';
import ProgressBar from '../components/ui/ProgressBar';
import EmptyState  from '../components/ui/EmptyState';
import Spinner     from '../components/ui/Spinner';
import Modal       from '../components/ui/Modal';
import {
  TrendingUp, AlertCircle, CheckCircle,
  Sparkles, BookOpen, ArrowRight, Plus, X,
  PlayCircle, FileSearch, Briefcase, Target,
  MessageCircle, Globe, Clock, Zap, Layers,
} from 'lucide-react';

/* ── Rotating palette for trending skill cards (cycled by index, not tied to a category) ── */
const TREND_COLORS = ['#6366F1', '#10B981', '#F59E0B', '#EC4899', '#3B82F6', '#8B5CF6', '#06B6D4', '#EF4444'];

/* ── Trusted official/free resources per skill, keyed lowercase ── */
const SKILL_RESOURCE_MAP = {
  'aws':          { label: 'AWS Getting Started',       url: 'https://aws.amazon.com/getting-started/' },
  'azure':        { label: 'Microsoft Learn: Azure',    url: 'https://learn.microsoft.com/en-us/azure/' },
  'gcp':          { label: 'Google Cloud Docs',         url: 'https://cloud.google.com/docs' },
  'ci/cd':        { label: 'GitHub Actions Docs',       url: 'https://docs.github.com/en/actions' },
  'docker':       { label: 'Docker Docs',                url: 'https://docs.docker.com/' },
  'kubernetes':   { label: 'Kubernetes Docs',            url: 'https://kubernetes.io/docs/home/' },
  'jenkins':      { label: 'Jenkins Docs',               url: 'https://www.jenkins.io/doc/' },
  'java':         { label: 'Oracle Java Tutorials',      url: 'https://docs.oracle.com/javase/tutorial/' },
  'python':       { label: 'Python Official Docs',       url: 'https://docs.python.org/3/' },
  'javascript':   { label: 'MDN JavaScript Guide',       url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript' },
  'typescript':   { label: 'TypeScript Handbook',        url: 'https://www.typescriptlang.org/docs/' },
  'react':        { label: 'React Docs',                 url: 'https://react.dev/learn' },
  'node.js':      { label: 'Node.js Docs',               url: 'https://nodejs.org/en/docs' },
  'node':         { label: 'Node.js Docs',               url: 'https://nodejs.org/en/docs' },
  'express':      { label: 'Express.js Docs',            url: 'https://expressjs.com/' },
  'mongodb':      { label: 'MongoDB Docs',               url: 'https://www.mongodb.com/docs/' },
  'mysql':        { label: 'MySQL Docs',                 url: 'https://dev.mysql.com/doc/' },
  'postgresql':   { label: 'PostgreSQL Docs',            url: 'https://www.postgresql.org/docs/' },
  'sql server':   { label: 'SQL Server Docs',            url: 'https://learn.microsoft.com/en-us/sql/sql-server/' },
  'git':          { label: 'Git Docs',                   url: 'https://git-scm.com/doc' },
  'graphql':      { label: 'GraphQL Docs',               url: 'https://graphql.org/learn/' },
  'django':       { label: 'Django Docs',                url: 'https://docs.djangoproject.com/' },
  'flask':        { label: 'Flask Docs',                 url: 'https://flask.palletsprojects.com/' },
  'fastapi':      { label: 'FastAPI Docs',               url: 'https://fastapi.tiangolo.com/' },
  'figma':        { label: 'Figma Learn',                url: 'https://help.figma.com/' },
  'linux':        { label: 'Linux Journey',              url: 'https://linuxjourney.com/' },
  'php':          { label: 'PHP Manual',                 url: 'https://www.php.net/manual/en/' },
  '.net':         { label: '.NET Docs',                  url: 'https://learn.microsoft.com/en-us/dotnet/' },
  'machine learning': { label: 'Google ML Crash Course', url: 'https://developers.google.com/machine-learning/crash-course' },
};

/* ── Rough self-study time estimate per skill, keyed lowercase ── */
const LEARNING_TIME_MAP = {
  'git': '~2-3 Days', 'figma': '~2-3 Days', 'jira': '~2-3 Days', 'ci/cd': '~3-5 Days',
  'docker': '~5-7 Days', 'graphql': '~5-7 Days', 'rest apis': '~3-5 Days',
  'sql server': '~1 Week', 'mongodb': '~1 Week', 'mysql': '~1 Week', 'postgresql': '~1 Week',
  'node.js': '~1-2 Weeks', 'node': '~1-2 Weeks', 'express': '~1 Week',
  'react': '~1-2 Weeks', 'typescript': '~1-2 Weeks', 'django': '~1-2 Weeks', 'flask': '~1 Week',
  'fastapi': '~1 Week', 'kubernetes': '~2-3 Weeks', 'jenkins': '~1-2 Weeks',
  'aws': '~2-3 Weeks', 'azure': '~2-3 Weeks', 'gcp': '~2-3 Weeks',
  'java': '~3-4 Weeks', 'python': '~2-3 Weeks', 'machine learning': '~4+ Weeks',
};

// roadmap.sh publishes a guide per slug like /aws, /react, /docker — this is the
// generic fallback whenever a skill has no curated entry above.
const roadmapShUrl = (skill) =>
  `https://roadmap.sh/${encodeURIComponent(skill.toLowerCase().trim().replace(/[.\s/]+/g, '-'))}`;

const freeCodeCampUrl = (skill) =>
  `https://www.freecodecamp.org/news/search/?query=${encodeURIComponent(skill)}`;

// Primary = curated official doc if we have one, else roadmap.sh.
// Secondary = roadmap.sh when the primary was curated, else freeCodeCamp — keeps
// the two buttons distinct instead of ever showing the same link twice.
function getSkillResources(skill) {
  const key      = skill.toLowerCase().trim();
  const official = SKILL_RESOURCE_MAP[key];
  const roadmap  = { label: 'roadmap.sh Guide', url: roadmapShUrl(skill) };

  return {
    primary:   official || roadmap,
    secondary: official ? roadmap : { label: 'freeCodeCamp', url: freeCodeCampUrl(skill) },
  };
}

const getLearningTime = (skill) => LEARNING_TIME_MAP[skill.toLowerCase().trim()] || '~1-2 Weeks';

/* ── Shared section heading style ── */
function SectionIcon({ icon: Icon, color = T.color.primary }) {
  return (
    <div style={{
      width:          T.icon.navBox,          // 25
      height:         T.icon.navBox,          // 25
      borderRadius:   T.radius.small,
      background:     `${color}18`,
      border:         `1px solid ${color}25`,
      display:        'flex',
      alignItems:     'center',
      justifyContent: 'center',
      flexShrink:     0,
    }}>
      <Icon size={T.icon.nav} color={color} />  {/* 18px icon in 25px box */}
    </div>
  );
}

/* ── Estimated impact of closing one skill gap, derived from real match data ──
   Mirrors the backend's 70% skill-overlap / 30% tfidf weighting (matcher.py):
   removing a skill from a job's missing list adds (100 / job_skill_count) * 0.7
   points to that job's score. We average the delta across affected jobs and
   count how many would newly cross the "strong match" (70%) threshold. ── */
function computeSkillImpact(skill, results) {
  let totalDelta = 0, affectedJobs = 0, newlyEligible = 0;

  results.forEach(r => {
    const missing = parseMissingSkills(r.missing_skills);
    if (!missing.includes(skill)) return;
    const matched = parseMissingSkills(r.matched_skills);
    const jobSkillCount = matched.length + missing.length;
    if (!jobSkillCount) return;

    const delta = (100 / jobSkillCount) * 0.7;
    totalDelta += delta;
    affectedJobs += 1;
    if (r.match_score < 70 && r.match_score + delta >= 70) newlyEligible += 1;
  });

  return {
    avgDelta: affectedJobs ? Math.round(totalDelta / affectedJobs) : 0,
    newlyEligible,
    affectedJobs,
  };
}

/* ── Slide-over drawer: why a skill matters + AI cheat-sheet + resources ── */
function SkillDrawer({ skill, results, onClose }) {
  const [cheatSheet,  setCheatSheet]  = useState('');
  const [loadingSheet,setLoadingSheet]= useState(false);
  const [sheetError,  setSheetError]  = useState('');

  const relatedJobs = results
    .filter(r => parseMissingSkills(r.missing_skills).includes(skill))
    .slice(0, 6);

  useEffect(() => {
    if (!skill) return;
    setCheatSheet(''); setSheetError(''); setLoadingSheet(true);

    athenaAPI.chat({
      message: `Give me a quick cheat-sheet for the skill "${skill}" for a job seeker preparing interviews. ` +
                `Respond in plain text only (no markdown symbols) as exactly 3 short bullet points covering ` +
                `the key concepts to know, followed by 2 common technical interview questions for "${skill}". ` +
                `Keep the whole thing under 120 words.`,
    })
      .then(({ data }) => setCheatSheet(data?.content || ''))
      .catch(()  => setSheetError('Could not generate the cheat-sheet right now.'))
      .finally(() => setLoadingSheet(false));
  }, [skill]);

  if (!skill) return null;

  const ytUrl   = `https://www.youtube.com/results?search_query=${encodeURIComponent(skill + ' tutorial')}`;
  const docsUrl = `https://www.google.com/search?q=${encodeURIComponent(skill + ' official documentation')}`;

  return (
    <div
      onClick={onClose}
      className="anim-fadeIn"
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)',
        backdropFilter: 'blur(3px)', zIndex: 1000, display: 'flex',
        justifyContent: 'flex-end',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="anim-fadeInUp"
        style={{
          width: 'min(420px, 100%)', height: '100%', overflowY: 'auto',
          background: 'var(--bg-card)', borderLeft: '1px solid var(--border)',
          boxShadow: '-20px 0 60px rgba(0,0,0,0.4)',
        }}
      >
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '18px 20px', borderBottom: '1px solid var(--border)',
          position: 'sticky', top: 0, background: 'var(--bg-card)', zIndex: 1,
        }}>
          <div style={{ display:'flex', alignItems:'center', gap:9 }}>
            <SectionIcon icon={Target} color={T.color.danger} />
            <p style={{ fontSize:16, fontWeight:700, color:T.color.cardHeading }}>{skill}</p>
          </div>
          <button
            onClick={onClose}
            style={{ background:'none', border:'none', cursor:'pointer', color:T.color.textSecondary, display:'flex', padding:4 }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding:20, display:'flex', flexDirection:'column', gap:22 }}>

          {/* Why it matters */}
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <Briefcase size={14} color={T.color.primary} />
              <p style={{ fontSize:13, fontWeight:600, color:T.color.cardHeading }}>
                Why it matters
              </p>
              <Badge color="gray" size="sm">{relatedJobs.length} jobs</Badge>
            </div>

            {relatedJobs.length === 0 ? (
              <p style={{ fontSize:12, color:T.color.textSecondary }}>
                No matched jobs currently reference this skill.
              </p>
            ) : (
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                {relatedJobs.map(job => (
                  <a
                    key={job.job_id}
                    href={job.job_url || undefined}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display:'block', textDecoration:'none',
                      background:'var(--bg-elevated)', border:'1px solid var(--border)',
                      borderRadius:T.radius.inner, padding:'10px 12px',
                    }}
                  >
                    <p style={{ fontSize:12.5, fontWeight:600, color:T.color.textPrimary, marginBottom:2 }}>
                      {job.title}
                    </p>
                    <p style={{ fontSize:11, color:T.color.textSecondary }}>
                      {job.company} {job.location ? `· ${job.location}` : ''}
                    </p>
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* AI cheat-sheet */}
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <Sparkles size={14} color={T.color.primary} />
              <p style={{ fontSize:13, fontWeight:600, color:T.color.cardHeading }}>
                Quick AI Cheat-Sheet
              </p>
            </div>

            <div style={{
              background:'rgba(99,102,241,0.06)', border:'1px solid rgba(99,102,241,0.18)',
              borderRadius:T.radius.inner, padding:'14px 16px', minHeight:64,
            }}>
              {loadingSheet ? (
                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                  <Spinner size={14} />
                  <span style={{ fontSize:12, color:T.color.textSecondary }}>Generating cheat-sheet…</span>
                </div>
              ) : sheetError ? (
                <p style={{ fontSize:12, color:T.color.danger }}>{sheetError}</p>
              ) : (
                <p style={{ fontSize:12.5, color:T.color.textSecondary, lineHeight:1.8, whiteSpace:'pre-wrap' }}>
                  {cheatSheet}
                </p>
              )}
            </div>
          </div>

          {/* Curated resources */}
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              <BookOpen size={14} color={T.color.primary} />
              <p style={{ fontSize:13, fontWeight:600, color:T.color.cardHeading }}>
                Curated Resources
              </p>
            </div>
            <div style={{ display:'flex', gap:10 }}>
              <a href={ytUrl} target="_blank" rel="noreferrer" style={{ flex:1 }}>
                <Button variant="secondary" size="sm" fullWidth icon={<PlayCircle size={T.icon.button} />}>
                  YouTube
                </Button>
              </a>
              <a href={docsUrl} target="_blank" rel="noreferrer" style={{ flex:1 }}>
                <Button variant="secondary" size="sm" fullWidth icon={<FileSearch size={T.icon.button} />}>
                  Official Docs
                </Button>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Skills() {
  const navigate  = useNavigate();
  const toast     = useAppToast();
  const [results,      setResults]      = useState([]);
  const [loading,       setLoading]      = useState(true);
  const [activeTab,     setActiveTab]    = useState('gaps');
  const [activeResume,  setActiveResume] = useState(null);
  const [addingSkill,   setAddingSkill]  = useState(null);   // skill currently being injected
  const [drawerSkill,   setDrawerSkill]  = useState(null);   // skill shown in the slide-over

  // ── Live trending skills (aggregated from real ingested jobs) ──
  const [trending,        setTrending]        = useState([]);
  const [trendingTotal,   setTrendingTotal]   = useState(0);
  const [resumeSkillKeys, setResumeSkillKeys] = useState([]);
  const [trendingLoading, setTrendingLoading] = useState(false);
  const [trendingLoaded,  setTrendingLoaded]  = useState(false);
  const [trendingModal,   setTrendingModal]   = useState(null); // skill object whose jobs list is open

  const loadResults = () => matchAPI.getResults().then(r => setResults(r.data?.results || []));

  useEffect(() => {
    Promise.all([
      loadResults(),
      resumeAPI.getAll().then(r => {
        const active = (r.data || []).find(x => x.is_active);
        if (active) setActiveResume(active);
      }).catch(() => {}),
    ])
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  /* ── Quick-inject a missing skill into the active resume, then re-score in the background ── */
  const addSkillToResume = async (skill) => {
    if (!activeResume) {
      toast?.error('No active resume selected. Upload or select one first.');
      return;
    }
    setAddingSkill(skill);
    try {
      await resumeAPI.addSkill(activeResume.resume_id, skill);
      toast?.success(`✅ "${skill}" added to your resume — re-scoring jobs…`);
      await matchAPI.matchAll();
      await loadResults();
      toast?.success(`🎯 Re-scoring complete for "${skill}"`);
    } catch (e) {
      toast?.error(e.response?.data?.message || `Failed to add "${skill}" to resume.`);
    } finally {
      setAddingSkill(null);
    }
  };

  /* ── Lazy-load live trending skills the first time the tab is opened ── */
  useEffect(() => {
    if (activeTab !== 'trending' || trendingLoaded) return;
    setTrendingLoading(true);
    jobsAPI.getSkillTrends()
      .then(({ data }) => {
        setTrending(data?.skills || []);
        setTrendingTotal(data?.total_jobs || 0);
        setResumeSkillKeys(data?.resume_skills || []);
      })
      .catch(() => {})
      .finally(() => { setTrendingLoading(false); setTrendingLoaded(true); });
  }, [activeTab, trendingLoaded]);

  /* ── Aggregate missing skills ── */
  const missingMap = {};
  results.forEach(r => {
    parseMissingSkills(r.missing_skills).forEach(s => {
      missingMap[s] = (missingMap[s] || 0) + 1;
    });
  });
  const topMissing = Object.entries(missingMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  /* ── Dynamic learning roadmap, built straight from topMissing (already ordered
     by market frequency — the skills causing the biggest match-score drop lead). ── */
  const roadmapItems = topMissing.map(([skill, count], idx) => ({
    skill,
    count,
    stepNumber:   idx + 1,
    impact:       computeSkillImpact(skill, results),
    learningTime: getLearningTime(skill),
    resources:    getSkillResources(skill),
  }));

  const PHASE1_SIZE   = Math.min(4, roadmapItems.length);
  const roadmapPhases = [
    {
      key: 'phase1', title: 'Phase 1: High Priority', icon: Zap,
      color: T.color.danger, badgeColor: 'danger',
      items: roadmapItems.slice(0, PHASE1_SIZE),
    },
    {
      key: 'phase2', title: 'Phase 2: Secondary Skills', icon: Layers,
      color: T.color.primary, badgeColor: 'primary',
      items: roadmapItems.slice(PHASE1_SIZE),
    },
  ].filter(phase => phase.items.length > 0);

  /* ── Score distribution ── */
  const high   = results.filter(r => r.match_score >= 70).length;
  const medium = results.filter(r => r.match_score >= 50 && r.match_score < 70).length;
  const low    = results.filter(r => r.match_score <  50).length;
  const avg    = results.length
    ? Math.round(results.reduce((a, r) => a + r.match_score, 0) / results.length)
    : 0;

  const TABS = [
    { key:'gaps',      label:'Skill Gaps',      icon: AlertCircle },
    { key:'trending',  label:'Trending Skills', icon: TrendingUp  },
    { key:'resources', label:'Learning Path',   icon: BookOpen    },
  ];

  return (
    <AppLayout>
      <div style={{ display:'flex', flexDirection:'column', gap: T.space.sectionGap }}>

        {/* ── Page header ── */}
        <div className="anim-fadeInUp">
          <h1 style={{
            fontSize:     22,
            fontWeight:   700,
            color:        T.color.cardHeading,
            marginBottom: 4,
            letterSpacing:T.font.spacingNormal,
          }}>
            Skill Gap Analysis
          </h1>
          <p style={{
            fontSize:     13,
            color:        T.color.textSecondary,
            letterSpacing:T.font.spacingNormal,
            lineHeight:   1.6,
          }}>
            Identify missing skills and trending technologies to accelerate your career.
          </p>
        </div>

        {/* ── Overview KPI cards ── */}
        <div
          className="anim-fadeInUp delay-1"
          style={{ display:'grid', gridTemplateColumns:'repeat(4, 1fr)', gap:14 }}
        >
          {[
            {
              label: 'Avg Match Score',
              value: `${avg}%`,
              color:  scoreColor(avg),
              sub:   'across all jobs',
            },
            {
              label: 'Strong Matches',
              value:  high,
              color:  T.color.success,
              sub:   '≥70% compatibility',
            },
            {
              label: 'Moderate',
              value:  medium,
              color:  T.color.warning,
              sub:   '50–69% compatibility',
            },
            {
              label: 'Skills to Learn',
              value:  topMissing.length,
              color:  T.color.danger,
              sub:   'top missing skills',
            },
          ].map(({ label, value, color, sub }) => (
            <div
              key={label}
              style={{
                background:   'var(--bg-card)',
                border:       '1px solid var(--border)',
                borderRadius: T.radius.card,
                padding:      T.space.cardPadding,
              }}
            >
              {/* Label — same style as StatCard for consistency */}
              <p style={{
                fontSize:      T.font.statLabelSize,       // 11
                fontWeight:    T.font.statLabelWeight,     // 600
                color:         T.color.textLabel,          // #AEB1B9 ← your request
                textTransform: 'uppercase',
                letterSpacing: T.font.spacingWide,         // 0.07em
                marginBottom:  10,
                lineHeight:    1.4,
              }}>
                {label}
              </p>

              {/* Value — coloured */}
              <p style={{
                fontSize:     T.font.statValueSize,        // 28
                fontWeight:   T.font.statValueWeight,      // 800
                color,
                lineHeight:   1,
                letterSpacing:T.font.spacingTight,
                marginBottom: 6,
              }}>
                {value}
              </p>

              {/* Sub */}
              <p style={{
                fontSize:     T.font.statLabelSize,
                color:        T.color.cardValueSub,        // #9FA3AC
                letterSpacing:T.font.spacingNormal,
                lineHeight:   1.4,
              }}>
                {sub}
              </p>
            </div>
          ))}
        </div>

        {/* ── Tabs ── */}
        <div
          className="anim-fadeInUp delay-2"
          style={{
            display:      'flex',
            gap:          4,
            background:   'var(--bg-card)',
            border:       '1px solid var(--border)',
            borderRadius: 12,
            padding:      4,
            width:        'fit-content',
          }}
        >
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              style={{
                display:    'flex',
                alignItems: 'center',
                gap:        7,
                padding:    '8px 16px',
                borderRadius:9,
                border:     'none',
                cursor:     'pointer',
                fontSize:   13,
                fontWeight: activeTab === key ? 600 : 400,
                letterSpacing: T.font.spacingNormal,
                color:      activeTab === key ? 'white' : T.color.textSecondary,
                background: activeTab === key
                  ? 'linear-gradient(135deg, #6366F1, #8B5CF6)'
                  : 'transparent',
                transition: 'all 0.18s ease',
              }}
            >
              <Icon size={T.icon.button} />
              {label}
            </button>
          ))}
        </div>

        {/* ══════════════ TAB: GAPS ══════════════ */}
        {activeTab === 'gaps' && (
          <div className="anim-fadeIn" style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:20 }}>

            {/* ── Missing skills card ── */}
            <Card>
              {/* Card heading row */}
              <div style={{
                display:     'flex',
                alignItems:  'center',
                gap:         10,
                marginBottom:20,
              }}>
                {/* Icon — 25×25 as requested */}
                <SectionIcon icon={AlertCircle} color={T.color.danger} />

                <p style={{
                  fontWeight:   T.font.cardTitleWeight,   // 600
                  fontSize:     T.font.cardTitleSize,     // 15 ← increased
                  color:        T.color.cardHeading,      // #F9FAFB
                  letterSpacing:T.font.spacingNormal,
                  lineHeight:   1.3,
                }}>
                  Top Missing Skills
                </p>

                {topMissing.length > 0 && (
                  <Badge color="danger">{topMissing.length}</Badge>
                )}
              </div>

              {loading ? (
                <div style={{ display:'flex', justifyContent:'center', padding:32 }}>
                  <Spinner />
                </div>
              ) : topMissing.length === 0 ? (
                <EmptyState
                  icon="✅"
                  title="No gaps detected"
                  desc="Run job matching first to identify your skill gaps."
                  action={
                    <Button variant="primary" size="sm" onClick={() => navigate('/jobs')}>
                      Match Jobs
                    </Button>
                  }
                />
              ) : (
                <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                  {topMissing.map(([skill, count], i) => {
                    const pct    = Math.round((count / results.length) * 100);
                    const impact = computeSkillImpact(skill, results);
                    const isAdding = addingSkill === skill;

                    return (
                      <div
                        key={skill}
                        className={`anim-fadeInUp delay-${Math.min(i+1,5)}`}
                        onClick={() => setDrawerSkill(skill)}
                        style={{
                          borderRadius: T.radius.inner,
                          padding:      '10px 12px',
                          margin:       '-10px -12px',
                          cursor:       'pointer',
                          transition:   'background 0.15s ease',
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-elevated)'; }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                      >

                        {/* Skill name row */}
                        <div style={{
                          display:        'flex',
                          justifyContent: 'space-between',
                          alignItems:     'center',
                          marginBottom:   7,
                          gap:            10,
                        }}>
                          {/* Skill name — font size increased */}
                          <span style={{
                            fontSize:     T.font.skillLabelSize,    // 13 ← increased
                            fontWeight:   T.font.skillLabelWeight,  // 600 ← increased
                            color:        T.color.textPrimary,
                            letterSpacing:T.font.spacingNormal,
                          }}>
                            {skill}
                          </span>

                          <div style={{ display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
                            {/* Percentage — larger, red */}
                            <span style={{
                              fontSize:   14,                         // ← increased from 12
                              fontWeight: 700,
                              color:      T.color.danger,             // #EF4444 ← your request
                              letterSpacing:T.font.spacingTight,
                            }}>
                              {pct}%
                            </span>

                            {/* Quick add-to-resume action */}
                            <Button
                              variant="glass"
                              size="xs"
                              icon={<Plus size={12} />}
                              loading={isAdding}
                              disabled={isAdding}
                              onClick={e => { e.stopPropagation(); addSkillToResume(skill); }}
                            >
                              Add to Resume
                            </Button>
                          </div>
                        </div>

                        {/* Progress bar */}
                        <ProgressBar
                          value={pct}
                          color={T.color.danger}
                          showValue={false}
                          height={7}                                // ← slightly taller bar
                        />

                        {/* Missing in X of Y jobs + projected uplift badges */}
                        <div style={{
                          display:       'flex',
                          flexWrap:      'wrap',
                          alignItems:    'center',
                          gap:           8,
                          marginTop:     7,
                        }}>
                          <p style={{
                            fontSize:     12,
                            color:        T.color.textSecondary,
                            letterSpacing:T.font.spacingNormal,
                            lineHeight:   1.5,
                            margin:       0,
                          }}>
                            Missing in{' '}
                            <span style={{ color:T.color.danger, fontWeight:600 }}>
                              {count}
                            </span>
                            {' '}of {results.length} matched jobs
                          </p>

                          {impact.avgDelta > 0 && (
                            <Badge color="success" size="sm">
                              +{impact.avgDelta}% Match Score
                            </Badge>
                          )}
                          {impact.newlyEligible > 0 && (
                            <Badge color="purple" size="sm">
                              +{impact.newlyEligible} Eligible Job{impact.newlyEligible > 1 ? 's' : ''}
                            </Badge>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* ── Match distribution card ── */}
            <Card>
              {/* Card heading row */}
              <div style={{
                display:     'flex',
                alignItems:  'center',
                gap:         10,
                marginBottom:20,
              }}>
                <SectionIcon icon={CheckCircle} color={T.color.success} />
                <p style={{
                  fontWeight:   T.font.cardTitleWeight,
                  fontSize:     T.font.cardTitleSize,
                  color:        T.color.cardHeading,
                  letterSpacing:T.font.spacingNormal,
                  lineHeight:   1.3,
                }}>
                  Match Distribution
                </p>
              </div>

              {/* Donut chart */}
              <div style={{ textAlign:'center', marginBottom:24 }}>
                <div style={{
                  width:          110,
                  height:         110,
                  borderRadius:   '50%',
                  margin:         '0 auto 14px',
                  background:     results.length
                    ? `conic-gradient(${scoreColor(avg)} ${avg * 3.6}deg, var(--border) 0deg)`
                    : 'var(--border)',
                  display:        'flex',
                  alignItems:     'center',
                  justifyContent: 'center',
                }}>
                  <div style={{
                    width:          84,
                    height:         84,
                    borderRadius:   '50%',
                    background:     'var(--bg-card)',
                    display:        'flex',
                    flexDirection:  'column',
                    alignItems:     'center',
                    justifyContent: 'center',
                    gap:            2,
                  }}>
                    <span style={{
                      fontSize:     22,
                      fontWeight:   800,
                      color:        scoreColor(avg),
                      lineHeight:   1,
                      letterSpacing:T.font.spacingTight,
                    }}>
                      {avg}%
                    </span>
                    <span style={{
                      fontSize:     10,
                      color:        T.color.textLabel,
                      letterSpacing:T.font.spacingNormal,
                    }}>
                      avg
                    </span>
                  </div>
                </div>
                <p style={{
                  fontSize:     12,
                  color:        T.color.textSecondary,
                  letterSpacing:T.font.spacingNormal,
                }}>
                  Based on {results.length} job matches
                </p>
              </div>

              {/* Distribution bars */}
              <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                {[
                  { label:'Strong Match ≥70%',  value:high,   color:T.color.success },
                  { label:'Moderate 50–69%',     value:medium, color:T.color.warning },
                  { label:'Weak Match <50%',     value:low,    color:T.color.danger  },
                ].map(({ label, value, color }) => (
                  <div key={label}>
                    <div style={{
                      display:        'flex',
                      justifyContent: 'space-between',
                      alignItems:     'center',
                      marginBottom:   6,
                    }}>
                      <span style={{
                        fontSize:     12,
                        color:        T.color.textSecondary,
                        letterSpacing:T.font.spacingNormal,
                      }}>
                        {label}
                      </span>
                      <span style={{
                        fontSize:   13,
                        fontWeight: 700,
                        color,
                        letterSpacing:T.font.spacingTight,
                      }}>
                        {value} jobs
                      </span>
                    </div>
                    <ProgressBar
                      value={results.length ? Math.round((value / results.length) * 100) : 0}
                      color={color}
                      showValue={false}
                      height={6}
                    />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* ══════════════ TAB: TRENDING ══════════════ */}
        {activeTab === 'trending' && (
          <Card className="anim-fadeIn">
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:20 }}>
              <SectionIcon icon={TrendingUp} color={T.color.primary} />
              <p style={{
                fontWeight:   T.font.cardTitleWeight,
                fontSize:     T.font.cardTitleSize,
                color:        T.color.cardHeading,
                letterSpacing:T.font.spacingNormal,
              }}>
                {`Trending Market Skills (${new Date().getFullYear()})`}
              </p>
              {trendingTotal > 0 && (
                <Badge color="primary">{trendingTotal} live jobs analyzed</Badge>
              )}
            </div>

            {trendingLoading ? (
              <div style={{ display:'flex', justifyContent:'center', padding:32 }}>
                <Spinner />
              </div>
            ) : trending.length === 0 ? (
              <EmptyState
                icon="📡"
                title="No live job data yet"
                desc="Fetch jobs (RapidAPI or WhatsApp) so trending skills can be calculated from real postings."
                action={
                  <Button variant="primary" size="sm" onClick={() => navigate('/jobs')}>
                    Go to Jobs
                  </Button>
                }
              />
            ) : (
              <div style={{ display:'grid', gridTemplateColumns:'repeat(2,1fr)', gap:12 }}>
                {trending.map((skill, i) => {
                  const color   = TREND_COLORS[i % TREND_COLORS.length];
                  const inResume = resumeSkillKeys.includes(skill.key);

                  return (
                    <div
                      key={skill.key}
                      className={`anim-fadeInUp delay-${Math.min(i+1,5)}`}
                      onClick={() => setTrendingModal(skill)}
                      style={{
                        background:   'var(--bg-elevated)',
                        border:       '1px solid var(--border)',
                        borderRadius: T.radius.inner,
                        padding:      '14px 16px',
                        cursor:       'pointer',
                        transition:   'all 0.18s',
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.borderColor = `${color}50`;
                        e.currentTarget.style.transform   = 'translateY(-2px)';
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.borderColor = 'var(--border)';
                        e.currentTarget.style.transform   = 'translateY(0)';
                      }}
                    >
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:8, gap:8 }}>
                        <p style={{
                          fontSize:     T.font.skillLabelSize,
                          fontWeight:   T.font.skillLabelWeight,
                          color:        T.color.textPrimary,
                          letterSpacing:T.font.spacingNormal,
                        }}>
                          {skill.label}
                        </p>
                        {inResume ? (
                          <Badge color="success" size="sm">✓ In Your Resume</Badge>
                        ) : (
                          <Badge color="warning" size="sm">⚡ Missing Skill Gap</Badge>
                        )}
                      </div>
                      <ProgressBar
                        value={skill.percentage}
                        color={color}
                        showValue={false}
                        height={5}
                      />
                      <p style={{
                        fontSize:     11,
                        color:        T.color.textLabel,
                        marginTop:    5,
                        letterSpacing:T.font.spacingNormal,
                      }}>
                        Appears in {skill.count} of {trendingTotal} live matching jobs ({skill.percentage}%)
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {/* ══════════════ TAB: RESOURCES (dynamic roadmap) ══════════════ */}
        {activeTab === 'resources' && (
          <div className="anim-fadeIn" style={{ display:'flex', flexDirection:'column', gap:20 }}>

            {loading ? (
              <Card><div style={{ display:'flex', justifyContent:'center', padding:32 }}><Spinner /></div></Card>
            ) : roadmapItems.length === 0 ? (
              <Card>
                <EmptyState
                  icon="🎯"
                  title="No roadmap yet"
                  desc="Run job matching first so we can build a personalized learning path from your actual skill gaps."
                  action={
                    <Button variant="primary" size="sm" onClick={() => navigate('/jobs')}>
                      Match Jobs
                    </Button>
                  }
                />
              </Card>
            ) : (
              roadmapPhases.map(phase => (
                <Card key={phase.key}>
                  <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:22 }}>
                    <SectionIcon icon={phase.icon} color={phase.color} />
                    <p style={{
                      fontWeight:   T.font.cardTitleWeight,
                      fontSize:     T.font.cardTitleSize,
                      color:        T.color.cardHeading,
                      letterSpacing:T.font.spacingNormal,
                    }}>
                      {phase.title}
                    </p>
                    <Badge color={phase.badgeColor} size="sm">
                      {phase.items.length} skill{phase.items.length !== 1 ? 's' : ''}
                    </Badge>
                  </div>

                  <div style={{ display:'flex', flexDirection:'column' }}>
                    {phase.items.map((item, idx) => {
                      const isLast    = idx === phase.items.length - 1;
                      const isAdding  = addingSkill === item.skill;

                      return (
                        <div
                          key={item.skill}
                          className={`anim-fadeInUp delay-${Math.min(idx + 1, 5)}`}
                          style={{ display:'flex', gap:16, paddingBottom: isLast ? 0 : 22 }}
                        >
                          {/* Step marker + connecting line */}
                          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', flexShrink:0 }}>
                            <div style={{
                              width:36, height:36, borderRadius:'50%', flexShrink:0,
                              background:  `${phase.color}18`,
                              border:      `2px solid ${phase.color}`,
                              display:     'flex', alignItems:'center', justifyContent:'center',
                              fontSize:14, fontWeight:700, color:phase.color,
                            }}>
                              {item.stepNumber}
                            </div>
                            {!isLast && (
                              <div style={{ width:2, flex:1, background:'var(--border)', marginTop:4 }} />
                            )}
                          </div>

                          {/* Card body */}
                          <div style={{
                            flex:1, background:'var(--bg-elevated)', border:'1px solid var(--border)',
                            borderRadius:T.radius.inner, padding:'14px 16px',
                            transition:'border-color 0.18s ease',
                          }}>
                            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:10, marginBottom:10 }}>
                              <div>
                                <p style={{
                                  fontSize:13.5, fontWeight:700, color:T.color.textPrimary,
                                  textTransform:'capitalize', marginBottom:3,
                                }}>
                                  {item.skill}
                                </p>
                                <p style={{ fontSize:11.5, color:T.color.textSecondary }}>
                                  Missing in{' '}
                                  <span style={{ color:T.color.danger, fontWeight:600 }}>{item.count}</span>
                                  {' '}of {results.length} matched jobs
                                </p>
                              </div>

                              <Button
                                variant="glass"
                                size="xs"
                                icon={<CheckCircle size={12} />}
                                loading={isAdding}
                                disabled={isAdding}
                                onClick={() => addSkillToResume(item.skill)}
                              >
                                Mark as Learned
                              </Button>
                            </div>

                            <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom:12 }}>
                              <Badge color="gray" size="sm">
                                <Clock size={10} /> {item.learningTime}
                              </Badge>
                              {item.impact.avgDelta > 0 && (
                                <Badge color="success" size="sm">
                                  +{item.impact.avgDelta}% Compatibility
                                </Badge>
                              )}
                              {item.impact.newlyEligible > 0 && (
                                <Badge color="purple" size="sm">
                                  +{item.impact.newlyEligible} Eligible Job{item.impact.newlyEligible > 1 ? 's' : ''}
                                </Badge>
                              )}
                            </div>

                            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                              <a href={item.resources.primary.url} target="_blank" rel="noreferrer">
                                <Button variant="secondary" size="xs" icon={<FileSearch size={11} />}>
                                  {item.resources.primary.label}
                                </Button>
                              </a>
                              <a href={item.resources.secondary.url} target="_blank" rel="noreferrer">
                                <Button variant="secondary" size="xs" icon={<ArrowRight size={11} />}>
                                  {item.resources.secondary.label}
                                </Button>
                              </a>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ))
            )}

            {/* Personalized tip */}
            {topMissing.length > 0 && (
              <Card style={{ background:'rgba(99,102,241,0.05)', borderColor:'rgba(99,102,241,0.2)' }}>
                <div style={{ display:'flex', gap:10 }}>
                  <Sparkles size={16} color={T.color.primary} style={{ flexShrink:0, marginTop:1 }} />
                  <div>
                    <p style={{
                      fontSize:     13,
                      fontWeight:   600,
                      color:        T.color.primary,
                      marginBottom: 5,
                      letterSpacing:T.font.spacingNormal,
                    }}>
                      Personalized Recommendation
                    </p>
                    <p style={{
                      fontSize:     13,
                      color:        T.color.textSecondary,
                      lineHeight:   1.7,
                      letterSpacing:T.font.spacingNormal,
                    }}>
                      Based on your job matches, focus on{' '}
                      <strong style={{ color:T.color.textPrimary }}>
                        {topMissing.slice(0,3).map(([s]) => s).join(', ')}
                      </strong>.
                      {' '}These appear in {topMissing[0]?.[1]} of your matched job descriptions.
                    </p>
                  </div>
                </div>
              </Card>
            )}
          </div>
        )}
      </div>

      {drawerSkill && (
        <SkillDrawer
          skill={drawerSkill}
          results={results}
          onClose={() => setDrawerSkill(null)}
        />
      )}

      <Modal
        open={!!trendingModal}
        onClose={() => setTrendingModal(null)}
        title={trendingModal ? `${trendingModal.label} — required by ${trendingModal.jobs.length} job${trendingModal.jobs.length !== 1 ? 's' : ''}` : ''}
      >
        {trendingModal && (
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            {trendingModal.jobs.length === 0 ? (
              <p style={{ fontSize:13, color:T.color.textSecondary }}>
                No job details available for this skill.
              </p>
            ) : trendingModal.jobs.map((job, i) => {
              const Wrapper = job.url ? 'a' : 'div';
              return (
                <Wrapper
                  key={`${job.source}-${job.id}-${i}`}
                  {...(job.url ? { href: job.url, target: '_blank', rel: 'noreferrer' } : {})}
                  style={{
                    display:      'flex',
                    alignItems:   'center',
                    gap:          12,
                    textDecoration:'none',
                    background:   'var(--bg-elevated)',
                    border:       '1px solid var(--border)',
                    borderRadius: T.radius.inner,
                    padding:      '12px 14px',
                  }}
                >
                  <div style={{
                    width:36, height:36, borderRadius:9, flexShrink:0,
                    display:'flex', alignItems:'center', justifyContent:'center',
                    background: job.source === 'whatsapp' ? 'rgba(16,185,129,0.12)' : 'rgba(99,102,241,0.12)',
                  }}>
                    {job.source === 'whatsapp'
                      ? <MessageCircle size={16} color={T.color.success} />
                      : <Globe size={16} color={T.color.primary} />}
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontSize:13, fontWeight:600, color:T.color.textPrimary, marginBottom:2 }}>
                      {job.title}
                    </p>
                    <p style={{ fontSize:11.5, color:T.color.textSecondary }}>
                      {job.company} {' · '}
                      <span style={{ textTransform:'capitalize' }}>{job.source === 'whatsapp' ? 'WhatsApp' : 'RapidAPI'}</span>
                    </p>
                  </div>
                  {job.url && <ArrowRight size={14} color={T.color.textSecondary} />}
                </Wrapper>
              );
            })}
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { matchAPI, proposalAPI } from '../services/api';
import { scoreColor, parseMissingSkills } from '../utils/helpers';
import { TOKENS as T } from '../utils/designTokens';
import AppLayout   from '../components/layout/AppLayout';
import Card        from '../components/ui/Card';
import Badge       from '../components/ui/Badge';
import Spinner     from '../components/ui/Spinner';
import EmptyState  from '../components/ui/EmptyState';
import StatCard    from '../components/ui/StatCard';
import {
  TrendingUp, Send, Award, AlertTriangle, Trophy, ExternalLink,
} from 'lucide-react';
import {
  Tooltip, ResponsiveContainer, PieChart, Pie, Cell,
} from 'recharts';

/* ══════════════════════════════════════════
   CONSISTENT COLOR PALETTE
══════════════════════════════════════════ */
const PIE_STRONG   = '#10B981';
const PIE_MODERATE = '#F59E0B';
const PIE_WEAK     = '#EF4444';

/* ══════════════════════════════════════════
   CUSTOM TOOLTIP
══════════════════════════════════════════ */
const CustomTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{
      background:   '#111827',
      border:       '1px solid #2d3748',
      borderRadius: 10,
      padding:      '10px 14px',
      boxShadow:    '0 8px 24px rgba(0,0,0,0.4)',
    }}>
      {payload.map((p, i) => (
        <p key={i} style={{ fontSize:13, fontWeight:700, color:p.color || '#F9FAFB', letterSpacing:'0.03em' }}>
          {p.name}: {p.value}
        </p>
      ))}
    </div>
  );
};

/* ══════════════════════════════════════════
   CUSTOM PIE LEGEND
══════════════════════════════════════════ */
function PieLegend({ data }) {
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16, justifyContent:'center', paddingLeft:8 }}>
      {data.map(({ name, value, color, pct }) => (
        <div key={name}>
          <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:4 }}>
            <div style={{ width:12, height:12, borderRadius:3, background:color, flexShrink:0 }} />
            <span style={{ fontSize:13, fontWeight:500, color:'#9CA3AF', letterSpacing:'0.03em' }}>{name}</span>
          </div>
          <div style={{ display:'flex', alignItems:'baseline', gap:8, paddingLeft:22 }}>
            <span style={{ fontSize:26, fontWeight:800, color, lineHeight:1, letterSpacing:'0.01em' }}>{value}</span>
            <span style={{ fontSize:13, fontWeight:500, color:'#6B7280', letterSpacing:'0.03em' }}>jobs · {pct}%</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ══════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════ */
export default function Analytics() {
  const [results,    setResults]    = useState([]);
  const [sentCount,  setSentCount]  = useState(0);
  const [loading,    setLoading]    = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    Promise.all([
      matchAPI.getResults().catch(() => ({ data:{ results:[] } })),
      proposalAPI.getMyProposals().catch(() => ({ data:[] })),
    ]).then(([m, p]) => {
      setResults(m.data?.results || []);
      const proposals = Array.isArray(p.data) ? p.data : [];
      setSentCount(proposals.filter(item => item.status === 'sent').length);
    }).finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <AppLayout>
      <div style={{ display:'flex', justifyContent:'center', alignItems:'center', minHeight:'60vh' }}>
        <Spinner size={36} thickness={3} />
      </div>
    </AppLayout>
  );

  /* ── Derived metrics ── */
  const sorted = [...results].sort((a, b) => b.match_score - a.match_score);
  const avg    = results.length
    ? Math.round(results.reduce((a, r) => a + r.match_score, 0) / results.length)
    : 0;
  const high   = results.filter(r => r.match_score >= 70).length;
  const medium = results.filter(r => r.match_score >= 50 && r.match_score < 70).length;
  const low    = results.filter(r => r.match_score < 50).length;
  const total  = results.length;

  /* ── Pie chart data ── */
  const pieData = [
    { name:'Strong',   value:high,   color:PIE_STRONG,   pct: total ? Math.round((high   / total) * 100) : 0 },
    { name:'Moderate', value:medium, color:PIE_MODERATE, pct: total ? Math.round((medium / total) * 100) : 0 },
    { name:'Weak',     value:low,    color:PIE_WEAK,     pct: total ? Math.round((low    / total) * 100) : 0 },
  ].filter(d => d.value > 0);

  /* ── In-demand missing skills — aggregate frequency across all matched jobs ── */
  const missingSkillCounts = {};
  results.forEach(r => {
    parseMissingSkills(r.missing_skills).forEach(skill => {
      missingSkillCounts[skill] = (missingSkillCounts[skill] || 0) + 1;
    });
  });
  const topMissingSkills = Object.entries(missingSkillCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const maxSkillCount = topMissingSkills.length ? topMissingSkills[0][1] : 1;

  /* ── Top 5 opportunity spotlight ── */
  const top5 = sorted.slice(0, 5);

  return (
    <AppLayout>
      <div style={{ display:'flex', flexDirection:'column', gap:22 }}>

        {/* ── Header ── */}
        <div className="anim-fadeInUp">
          <h1 style={{
            fontSize:     22,
            fontWeight:   700,
            color:        T.color.cardHeading,
            marginBottom: 4,
            letterSpacing:T.font.spacingNormal,
          }}>
            Career Analytics
          </h1>
          <p style={{ fontSize:13, color:T.color.textSecondary, letterSpacing:T.font.spacingNormal }}>
            The insights that actually move your job search forward.
          </p>
        </div>

        {/* ── KPI cards ── */}
        <div
          className="anim-fadeInUp delay-1"
          style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:14 }}
        >
          <StatCard
            label="Strong Matches (70%+)"
            value={high}
            sub="high-compatibility jobs"
            color={T.color.success}
            icon={<Award size={T.icon.card} />}
          />
          <StatCard
            label="Average Match Rate"
            value={`${avg}%`}
            sub="across all analyzed jobs"
            color={scoreColor(avg)}
            icon={<TrendingUp size={T.icon.card} />}
          />
          <StatCard
            label="Applications Sent"
            value={sentCount}
            sub="proposals marked as sent"
            color={T.color.primary}
            icon={<Send size={T.icon.card} />}
          />
        </div>

        {/* ── No data state ── */}
        {results.length === 0 ? (
          <Card>
            <EmptyState
              icon="📊"
              title="No data yet"
              desc="Run job matching to see your analytics dashboard populate with insights."
            />
          </Card>
        ) : (
          <>
            {/* ── Donut + Missing skills row ── */}
            <div
              className="anim-fadeInUp delay-2"
              style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:18 }}
            >
              {/* ════ Donut — Match Distribution ════ */}
              <Card>
                <div style={{ marginBottom:20 }}>
                  <p style={{
                    fontWeight:   T.font.cardTitleWeight,
                    fontSize:     T.font.cardTitleSize,
                    color:        T.color.cardHeading,
                    letterSpacing:T.font.spacingNormal,
                    marginBottom: 4,
                  }}>
                    Match Distribution
                  </p>
                  <p style={{ fontSize:11, color:T.color.textLabel, letterSpacing:T.font.spacingNormal }}>
                    {total} jobs total
                  </p>
                </div>

                <div style={{ display:'flex', alignItems:'center', gap:20, minHeight:200 }}>
                  <div style={{ flexShrink:0 }}>
                    <ResponsiveContainer width={160} height={160}>
                      <PieChart>
                        <Pie
                          data={pieData}
                          cx="50%"
                          cy="50%"
                          innerRadius={50}
                          outerRadius={76}
                          paddingAngle={3}
                          dataKey="value"
                          strokeWidth={0}
                        >
                          {pieData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                        </Pie>
                        <Tooltip content={<CustomTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>

                    <div style={{ marginTop:-96, textAlign:'center', pointerEvents:'none' }}>
                      <p style={{ fontSize:22, fontWeight:800, color:scoreColor(avg), lineHeight:1 }}>{avg}%</p>
                      <p style={{ fontSize:10, color:T.color.textLabel, letterSpacing:'0.04em', marginTop:3 }}>avg</p>
                    </div>
                  </div>

                  <PieLegend data={pieData} />
                </div>
              </Card>

              {/* ════ In-Demand Missing Skills ════ */}
              <Card>
                <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', marginBottom:20 }}>
                  <div>
                    <p style={{
                      fontWeight:   T.font.cardTitleWeight,
                      fontSize:     T.font.cardTitleSize,
                      color:        T.color.cardHeading,
                      letterSpacing:T.font.spacingNormal,
                      marginBottom: 4,
                    }}>
                      In-Demand Missing Skills
                    </p>
                    <p style={{ fontSize:11, color:T.color.textLabel, letterSpacing:T.font.spacingNormal }}>
                      Most frequently missing across fetched jobs
                    </p>
                  </div>
                  <div style={{
                    width:33, height:33, borderRadius:8,
                    background:`${T.color.warning}18`, border:`1px solid ${T.color.warning}25`,
                    display:'flex', alignItems:'center', justifyContent:'center', color:T.color.warning, flexShrink:0,
                  }}>
                    <AlertTriangle size={T.icon.card} />
                  </div>
                </div>

                {topMissingSkills.length === 0 ? (
                  <EmptyState compact icon="✅" title="No skill gaps detected" desc="Your resume covers everything these jobs ask for." />
                ) : (
                  <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                    {topMissingSkills.map(([skill, count]) => (
                      <div key={skill}>
                        <div style={{ display:'flex', justifyContent:'space-between', marginBottom:5 }}>
                          <span style={{ fontSize:12, fontWeight:600, color:T.color.cardHeading, letterSpacing:T.font.spacingNormal }}>
                            {skill}
                          </span>
                          <span style={{ fontSize:11, color:T.color.textLabel }}>{count} job{count === 1 ? '' : 's'}</span>
                        </div>
                        <div style={{ height:6, borderRadius:4, background:'var(--border)', overflow:'hidden' }}>
                          <div style={{
                            height: '100%',
                            width:  `${Math.max(6, Math.round((count / maxSkillCount) * 100))}%`,
                            borderRadius: 4,
                            background: 'linear-gradient(90deg, #F59E0B, #EF4444)',
                          }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* ════ Top 5 Opportunity Spotlight ════ */}
            <Card className="anim-fadeInUp delay-3">
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:18 }}>
                <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                  <div style={{
                    width:36, height:36, borderRadius:10,
                    background:'rgba(245,158,11,0.12)',
                    display:'flex', alignItems:'center', justifyContent:'center', color:'#F59E0B', flexShrink:0,
                  }}>
                    <Trophy size={T.icon.section} />
                  </div>
                  <div>
                    <p style={{
                      fontWeight:   T.font.cardTitleWeight,
                      fontSize:     T.font.cardTitleSize,
                      color:        T.color.cardHeading,
                      letterSpacing:T.font.spacingNormal,
                    }}>
                      Top 5 Opportunity Spotlight
                    </p>
                    <p style={{ fontSize:11, color:T.color.textLabel, letterSpacing:T.font.spacingNormal }}>
                      Your best-fit jobs right now
                    </p>
                  </div>
                </div>
              </div>

              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {top5.map((r, i) => (
                  <div
                    key={r.job_id}
                    style={{
                      display:      'flex',
                      alignItems:   'center',
                      gap:          14,
                      background:   'var(--bg-elevated)',
                      border:       `1px solid ${i === 0 ? 'rgba(245,158,11,0.35)' : 'var(--border)'}`,
                      borderRadius: 12,
                      padding:      '13px 16px',
                      transition:   'all 0.15s',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--border-light)'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = i === 0 ? 'rgba(245,158,11,0.35)' : 'var(--border)'; }}
                  >
                    {/* Rank */}
                    <div style={{
                      width:          32,
                      height:         32,
                      borderRadius:   9,
                      background:     i === 0 ? 'rgba(245,158,11,0.15)' : 'var(--border)',
                      display:        'flex',
                      alignItems:     'center',
                      justifyContent: 'center',
                      fontSize:       13,
                      fontWeight:     800,
                      color:          i === 0 ? '#F59E0B' : T.color.textMuted,
                      flexShrink:     0,
                    }}>
                      #{i + 1}
                    </div>

                    {/* Info */}
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{
                        fontSize:     14,
                        fontWeight:   700,
                        color:        T.color.cardHeading,
                        whiteSpace:   'nowrap',
                        overflow:     'hidden',
                        textOverflow: 'ellipsis',
                        letterSpacing:T.font.spacingNormal,
                        marginBottom: 2,
                      }}>
                        {r.title || `Job #${r.job_id}`}
                      </p>
                      <p style={{ fontSize:12, color:T.color.textSecondary, letterSpacing:T.font.spacingNormal }}>
                        {r.company} · {r.location}
                      </p>
                    </div>

                    {/* Score badge */}
                    <Badge
                      color={r.match_score >= 70 ? 'success' : r.match_score >= 50 ? 'warning' : 'danger'}
                      size="lg"
                    >
                      {r.match_score}%
                    </Badge>

                    {/* Apply button */}
                    <button
                      onClick={() => r.job_url ? window.open(r.job_url, '_blank', 'noopener') : navigate('/jobs')}
                      style={{
                        display:        'flex',
                        alignItems:     'center',
                        gap:            6,
                        background:     'linear-gradient(135deg, #6366F1, #4f52d9)',
                        color:          '#ffffff',
                        border:         'none',
                        borderRadius:   9,
                        padding:        '8px 16px',
                        fontSize:       12,
                        fontWeight:     600,
                        cursor:         'pointer',
                        boxShadow:      '0 4px 14px rgba(99,102,241,0.28)',
                        flexShrink:     0,
                        whiteSpace:     'nowrap',
                      }}
                    >
                      Apply
                      <ExternalLink size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}
      </div>
    </AppLayout>
  );
}

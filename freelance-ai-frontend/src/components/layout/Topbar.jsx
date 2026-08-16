import { useLocation, useNavigate } from 'react-router-dom';
import { Bell, Sparkles, Mail, Send, FileCheck2, CheckCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getInitials, timeAgo } from '../../utils/helpers';
import { notificationAPI } from '../../services/api';
import { useState, useEffect, useRef, useCallback } from 'react';
import ThemeToggle from '../ui/ThemeToggle';

const PAGE_META = {
  '/dashboard':   { title:'Dashboard',          sub:'Welcome back'                     },
  '/resume':      { title:'Resume',             sub:'Upload and manage your resumes'   },
  '/jobs':        { title:'Job Matching',       sub:'Find and match opportunities'     },
  '/skills':      { title:'Skill Gap Analysis', sub:'Identify what to learn next'      },
  '/proposals':   { title:'Proposal Generator', sub:'AI-powered cover letters'         },
  '/analytics':   { title:'Career Analytics',   sub:'Track your progress over time'   },
  '/profile':     { title:'Profile',            sub:'Manage your account settings'    },
};

const NOTIF_ICON = {
  job_scoring:     Sparkles,
  email_sync:      Mail,
  application_sent:Send,
  resume_tailored: FileCheck2,
};

const NOTIF_COLOR = {
  job_scoring:     'var(--primary)',
  email_sync:      'var(--warning)',
  application_sent:'var(--success)',
  resume_tailored: 'var(--primary)',
};

const POLL_INTERVAL_MS = 30000;

export default function Topbar() {
  const { user }     = useAuth();
  const { pathname } = useLocation();
  const navigate      = useNavigate();
  const meta          = PAGE_META[pathname] || { title:'FreelanceAI', sub:'' };

  const [showNotif, setShowNotif]         = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount]     = useState(0);
  const panelRef = useRef(null);

  const fetchNotifications = useCallback(() => {
    notificationAPI.list()
      .then(({ data }) => {
        setNotifications(data?.notifications || []);
        setUnreadCount(data?.unread_count || 0);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  // Close on outside click
  useEffect(() => {
    if (!showNotif) return;
    const handleClick = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) setShowNotif(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showNotif]);

  const handleMarkAllRead = (e) => {
    e.stopPropagation();
    setNotifications(ns => ns.map(n => ({ ...n, is_read: true })));
    setUnreadCount(0);
    notificationAPI.markAllRead().catch(() => fetchNotifications());
  };

  const handleNotifClick = (n) => {
    if (!n.is_read) {
      setNotifications(ns => ns.map(x => x.notification_id === n.notification_id ? { ...x, is_read: true } : x));
      setUnreadCount(c => Math.max(0, c - 1));
      notificationAPI.markRead(n.notification_id).catch(() => {});
    }
    setShowNotif(false);
    if (n.link) navigate(n.link);
  };

  return (
    <header style={{
      height:       60,
      background:   'var(--topbar-bg)',
      backdropFilter:'blur(12px)',
      borderBottom: '1px solid var(--border)',
      display:      'flex',
      alignItems:   'center',
      justifyContent:'space-between',
      padding:      '0 28px',
      position:     'sticky',
      top:          0,
      zIndex:       50,
    }}>

      {/* Left — Page title */}
      <div>
        <h1 style={{
          fontSize:   16,
          fontWeight: 600,
          color:      'var(--text-primary)',
          lineHeight: 1.2,
        }}>
          {meta.title}
        </h1>
        {meta.sub && (
          <p style={{ fontSize:11, color:'var(--text-muted)', marginTop:1 }}>
            {meta.sub}
          </p>
        )}
      </div>

      {/* Right — Actions */}
      <div style={{ display:'flex', alignItems:'center', gap:8 }}>

        {/* Notification bell */}
        <div ref={panelRef} style={{ position:'relative' }}>
          <button
            onClick={() => setShowNotif(s => !s)}
            style={{
              width:          36,
              height:         36,
              borderRadius:   10,
              background:     showNotif ? 'var(--bg-elevated)' : 'transparent',
              border:         '1px solid transparent',
              display:        'flex',
              alignItems:     'center',
              justifyContent: 'center',
              cursor:         'pointer',
              color:          'var(--text-secondary)',
              transition:     'all 0.15s',
              position:       'relative',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-elevated)'}
            onMouseLeave={e => { if (!showNotif) e.currentTarget.style.background = 'transparent'; }}
          >
            <Bell size={16} />
            {/* Unread badge */}
            {unreadCount > 0 && (
              <div style={{
                position:      'absolute',
                top:           2,
                right:         2,
                minWidth:      15,
                height:        15,
                padding:       '0 3px',
                borderRadius:  8,
                background:    'var(--primary)',
                border:        '1.5px solid var(--bg-card)',
                display:       'flex',
                alignItems:    'center',
                justifyContent:'center',
                fontSize:      9,
                fontWeight:    700,
                color:         'white',
                lineHeight:    1,
              }}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </div>
            )}
          </button>

          {/* Dropdown */}
          {showNotif && (
            <div style={{
              position:     'absolute',
              top:          44,
              right:        0,
              width:        340,
              maxHeight:    420,
              display:      'flex',
              flexDirection:'column',
              background:   'var(--bg-card)',
              border:       '1px solid var(--border)',
              borderRadius: 12,
              boxShadow:    '0 20px 60px rgba(0,0,0,0.4)',
              overflow:     'hidden',
              animation:    'fadeInUp 0.2s ease',
              zIndex:       200,
            }}>
              <div style={{
                padding:       '12px 14px',
                borderBottom:  '1px solid var(--border)',
                display:       'flex',
                alignItems:    'center',
                justifyContent:'space-between',
                flexShrink:    0,
              }}>
                <p style={{ fontSize:13, fontWeight:600, color:'var(--text-primary)' }}>
                  Notifications{unreadCount > 0 ? ` (${unreadCount})` : ''}
                </p>
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    style={{
                      display:      'flex',
                      alignItems:   'center',
                      gap:          4,
                      background:   'transparent',
                      border:       'none',
                      cursor:       'pointer',
                      color:        'var(--primary)',
                      fontSize:     11,
                      fontWeight:   600,
                      padding:      '3px 6px',
                      borderRadius: 6,
                    }}
                  >
                    <CheckCheck size={12} />
                    Mark all read
                  </button>
                )}
              </div>

              <div style={{ overflowY:'auto', flex:1 }}>
                {notifications.length === 0 ? (
                  <div style={{ padding:'28px 14px', textAlign:'center' }}>
                    <p style={{ fontSize:12, color:'var(--text-muted)' }}>
                      You're all caught up — no notifications yet.
                    </p>
                  </div>
                ) : notifications.map((n, i) => {
                  const Icon  = NOTIF_ICON[n.type] || Bell;
                  const color = NOTIF_COLOR[n.type] || 'var(--primary)';
                  return (
                    <div
                      key={n.notification_id}
                      onClick={() => handleNotifClick(n)}
                      style={{
                        padding:      '10px 14px',
                        borderBottom: i < notifications.length - 1 ? '1px solid var(--border)' : 'none',
                        display:      'flex',
                        gap:          10,
                        cursor:       'pointer',
                        background:   n.is_read ? 'transparent' : 'var(--bg-elevated)',
                        transition:   'background 0.15s',
                      }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--border)'}
                      onMouseLeave={e => e.currentTarget.style.background = n.is_read ? 'transparent' : 'var(--bg-elevated)'}
                    >
                      <div style={{
                        width:          26,
                        height:         26,
                        borderRadius:   8,
                        background:     `${color}18`,
                        display:        'flex',
                        alignItems:     'center',
                        justifyContent: 'center',
                        color,
                        flexShrink:     0,
                        marginTop:      1,
                      }}>
                        <Icon size={13} />
                      </div>
                      <div style={{ flex:1, minWidth:0 }}>
                        <p style={{ fontSize:12, fontWeight:n.is_read ? 500 : 700, color:'var(--text-primary)', lineHeight:1.4 }}>
                          {n.title}
                        </p>
                        <p style={{ fontSize:11, color:'var(--text-secondary)', lineHeight:1.5, marginTop:1 }}>
                          {n.message}
                        </p>
                        <p style={{ fontSize:10, color:'var(--text-muted)', marginTop:3 }}>{timeAgo(n.created_at)}</p>
                      </div>
                      {!n.is_read && (
                        <div style={{
                          width:       6,
                          height:      6,
                          borderRadius:'50%',
                          background:  'var(--primary)',
                          flexShrink:  0,
                          marginTop:   6,
                        }} />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Theme toggle */}
        <ThemeToggle />

        {/* Divider */}
        <div style={{ width:1, height:20, background:'var(--border)' }} />

        {/* User avatar */}
        <div style={{
          display:    'flex',
          alignItems: 'center',
          gap:        8,
          padding:    '4px 10px 4px 4px',
          borderRadius: 10,
          cursor:     'pointer',
          transition: 'background 0.15s',
        }}
          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-elevated)'}
          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
        >
          <div style={{
            width:          30,
            height:         30,
            borderRadius:   '50%',
            background:     'linear-gradient(135deg, #6366F1, #8B5CF6)',
            display:        'flex',
            alignItems:     'center',
            justifyContent: 'center',
            fontSize:       11,
            fontWeight:     700,
            color:          'white',
          }}>
            {getInitials(user?.full_name)}
          </div>
          <p style={{ fontSize:12, fontWeight:500, color:'var(--text-primary)' }}>
            {user?.full_name?.split(' ')[0] || 'User'}
          </p>
        </div>
      </div>
    </header>
  );
}

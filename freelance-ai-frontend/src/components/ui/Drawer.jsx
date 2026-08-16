import { X } from 'lucide-react';

// Side panel sliding in from the right — used for detail previews where a
// centered Modal would feel too heavy (e.g. History item preview).
export default function Drawer({ open, onClose, title, children, width = 480 }) {
  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="anim-fadeIn"
      style={{
        position:   'fixed',
        inset:      0,
        background: 'rgba(0,0,0,0.55)',
        backdropFilter: 'blur(3px)',
        zIndex:     1000,
        display:    'flex',
        justifyContent: 'flex-end',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="anim-slideInRight"
        style={{
          width:        '100%',
          maxWidth:     width,
          height:       '100%',
          background:   'var(--bg-card)',
          borderLeft:   '1px solid var(--border)',
          boxShadow:    '-16px 0 40px rgba(0,0,0,0.35)',
          display:      'flex',
          flexDirection:'column',
        }}
      >
        <div style={{
          display:        'flex',
          alignItems:     'center',
          justifyContent: 'space-between',
          padding:        '18px 22px',
          borderBottom:   '1px solid var(--border)',
          flexShrink:     0,
        }}>
          <p style={{ fontSize:15, fontWeight:600, color:'var(--text-primary)' }}>{title}</p>
          <button
            onClick={onClose}
            style={{
              background: 'none', border:'none', cursor:'pointer',
              color: 'var(--text-muted)', display:'flex', padding:4,
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding:22, overflowY:'auto', flex:1 }}>
          {children}
        </div>
      </div>
    </div>
  );
}

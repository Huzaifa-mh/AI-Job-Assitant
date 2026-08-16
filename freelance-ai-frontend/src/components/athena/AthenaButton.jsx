import { X } from 'lucide-react';
import { useAthena } from './AthenaProvider';
import NexusLogo from '../ui/NexusLogo';

const BORDER_IDLE  = 'rgba(6,182,212,0.3)';
const BORDER_HOVER = 'rgba(6,182,212,0.65)';
const GLOW_IDLE     = '0 0 20px rgba(6,182,212,0.35), 0 8px 24px rgba(0,0,0,0.35)';
const GLOW_HOVER    = '0 0 28px rgba(6,182,212,0.6), 0 8px 24px rgba(0,0,0,0.4)';

export default function AthenaButton() {
  const { isOpen, hasUnread, toggleOpen } = useAthena();

  return (
    <button
      onClick={toggleOpen}
      className={`athena-fab${isOpen ? '' : ' anim-pulse'}`}
      title="Athena — AI Career Assistant"
      style={{
        position:      'fixed',
        bottom:        24,
        right:         24,
        width:         56,
        height:        56,
        borderRadius:  '50%',
        border:        `1px solid ${BORDER_IDLE}`,
        cursor:        'pointer',
        background:    'rgba(11,15,25,0.8)',
        backdropFilter:'blur(12px)',
        WebkitBackdropFilter:'blur(12px)',
        boxShadow:     GLOW_IDLE,
        display:       'flex',
        alignItems:    'center',
        justifyContent:'center',
        zIndex:        997,
        transition:    'transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease',
      }}
      onMouseEnter={e => {
        e.currentTarget.style.transform   = 'scale(1.05)';
        e.currentTarget.style.borderColor = BORDER_HOVER;
        e.currentTarget.style.boxShadow   = GLOW_HOVER;
      }}
      onMouseLeave={e => {
        e.currentTarget.style.transform   = 'scale(1)';
        e.currentTarget.style.borderColor = BORDER_IDLE;
        e.currentTarget.style.boxShadow   = GLOW_IDLE;
      }}
    >
      {isOpen
        ? <X size={22} color="#67E8F9" />
        : <NexusLogo size={36} />
      }

      {hasUnread && !isOpen && (
        <span style={{
          position: 'absolute',
          top: 4,
          right: 4,
          width: 12,
          height: 12,
          borderRadius: '50%',
          background: 'var(--success)',
          border: '2px solid #0b0f19',
        }} />
      )}
    </button>
  );
}

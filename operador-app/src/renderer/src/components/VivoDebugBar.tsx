interface Props {
  line1: string
  line2: string
}

export default function VivoDebugBar({ line1, line2 }: Props) {
  return (
    <div style={{
      fontFamily: 'monospace', fontSize: 10, padding: '2px 8px',
      wordBreak: 'break-all', lineHeight: 1.6,
      background: '#0a0a18', borderTop: '1px solid #222',
    }}>
      <span style={{ color: '#555' }}>{line1}</span>
      <br />
      <span style={{ color: '#e07b00' }}>{line2}</span>
    </div>
  )
}

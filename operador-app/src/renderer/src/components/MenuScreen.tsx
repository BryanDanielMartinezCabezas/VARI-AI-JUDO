interface Props {
  onDebug: () => void
  onVivo:  () => void
}

export default function MenuScreen({ onDebug, onVivo }: Props) {
  return (
    <div className="menu-screen">
      <div className="menu-logo">Var-AI-JUDO</div>
      <div className="menu-subtitle">Sistema de Árbitro Asistente por IA</div>
      <div className="menu-buttons">
        <button className="menu-btn menu-btn--debug" onClick={onDebug}>
          <span className="menu-btn-icon">▶</span>
          Modo Debug
          <span className="menu-btn-desc">Analiza un video grabado</span>
        </button>
        <button className="menu-btn menu-btn--vivo" onClick={onVivo}>
          <span className="menu-btn-icon">◉</span>
          Modo VIVO
          <span className="menu-btn-desc">Conecta cámaras en red local</span>
        </button>
      </div>
    </div>
  )
}
